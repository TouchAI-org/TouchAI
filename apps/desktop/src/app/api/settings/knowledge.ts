import {
    AppEvent,
    type AppEventMap,
    type KnowledgeIndexControlAckEvent,
    type KnowledgeIndexControlAction,
    type KnowledgeIndexControlEvent,
    type KnowledgeIndexPhase,
    type KnowledgeIndexProgress,
    type KnowledgeIndexState,
} from '@/app/api/windows/eventContracts';
import { knowledgeExtensionHost } from '@/platform/native/knowledgeExtension';
import { knowledgeModels } from '@/platform/native/knowledgeModels';
import { createWindowEvents, emitWindowEvent, listenWindowEvent } from '@/platform/windows/events';
import { getNativeWindowLabel } from '@/platform/windows/execution';

export type { KnowledgeIndexProgress } from '@/app/api/windows/eventContracts';
export type { KnowledgeExtensionHostStatus } from '@/platform/native/knowledgeExtension';
export type { KnowledgeIndexStatus, KnowledgeModelStatus } from '@/platform/native/knowledgeModels';
export const knowledgeModelSettings = knowledgeModels;
export const knowledgeExtensionSettings = knowledgeExtensionHost;

const OWNER_LABEL = 'main';

const indexEvents = createWindowEvents<Pick<AppEventMap, AppEvent.KNOWLEDGE_INDEX_PROGRESS>>({
    subscribe: [AppEvent.KNOWLEDGE_INDEX_PROGRESS],
    publish: [],
});

const idleProgress: KnowledgeIndexProgress = { phase: 'idle', modelId: null, done: 0, total: 0 };
// Covers listener registration and the owner's answer, so neither can wait without a deadline.
const CONTROL_TIMEOUT_MS = 2_000;
const OWNER_UNAVAILABLE = 'knowledge_index_owner_unavailable';
const DETACHED = 'knowledge_index_detached';
const WINDOW_UNNAMED = 'knowledge_index_window_unnamed';
const SUPERSEDED = 'knowledge_index_owner_superseded';
const PHASES: KnowledgeIndexPhase[] = ['idle', 'building', 'paused', 'failed', 'ready'];

interface Attempt {
    cancelled: boolean;
    stoppers: (() => void)[];
}

interface Attachment {
    cycle: number;
    attempt: Attempt;
}

interface Opening {
    cycle: number;
    attempt: Attempt;
    promise: Promise<Attachment>;
}

// What a request was, whom it was waiting on, and which attempt carries its answer.
interface Waiter {
    action: KnowledgeIndexControlAction;
    attempt: Attempt | null;
    handshake: number;
    succeed: () => void;
    fail: (error: unknown) => void;
}

let mirrored = idleProgress;
// The owner whose state is being shown, at the version last applied.
let owner: { id: string; revision: number } | null = null;
// Bumped whenever an answer establishes an owner, so older requests cannot establish another.
let handshake = 0;
const watchers = new Set<(progress: KnowledgeIndexProgress) => void>();
// Every in-flight request is settled by its own handler, kept open until then.
const waiting = new Map<string, Waiter>();
const inFlight = new Map<KnowledgeIndexControlAction, Promise<void>>();
// Bumped when the last watcher leaves, so callbacks and requests of an older cycle stay inert.
let cycle = 0;
let attached: Attachment | null = null;
let attaching: Opening | null = null;
// States from an owner that has not answered yet; shown once one of its answers lands.
const pending = new Map<string, KnowledgeIndexState>();

function mirror(progress: KnowledgeIndexProgress): void {
    mirrored = progress;
    for (const watcher of [...watchers]) watcher(progress);
}

function apply(state: KnowledgeIndexState): void {
    owner = { id: state.ownerId, revision: state.revision };
    mirror(state.progress);
}

function advance(state: KnowledgeIndexState): void {
    if (!owner || owner.id !== state.ownerId || owner.revision >= state.revision) return;
    apply(state);
}

function hold(state: KnowledgeIndexState): void {
    const held = pending.get(state.ownerId);
    if (!held || held.revision < state.revision) pending.set(state.ownerId, state);
}

/** An answer establishes its owner, and the newest held state of that owner wins. */
function establish(state: KnowledgeIndexState): void {
    apply(state);
    handshake += 1;
    const held = pending.get(state.ownerId);
    pending.delete(state.ownerId);
    if (held) advance(held);
}

function observe(state: KnowledgeIndexState): void {
    if (owner && state.ownerId === owner.id) advance(state);
    else hold(state);
}

function onProgress(state: KnowledgeIndexState, from: number, attempt: Attempt): void {
    if (attempt.cancelled || from !== cycle) return;
    observe(state);
}

function onAck(
    requestId: string,
    state: KnowledgeIndexState,
    from: number,
    attempt: Attempt
): void {
    if (attempt.cancelled || from !== cycle) return;
    const waiter = waiting.get(requestId);
    // An answer nobody waits for belongs to nothing, so it cannot touch the row.
    if (!waiter) return;
    if (!owner) {
        establish(state);
        succeed(requestId);
        return;
    }
    if (state.ownerId === owner.id) {
        advance(state);
        succeed(requestId);
        return;
    }
    // Only a current poll may move the mirror onto another owner; a stale control cannot.
    if (waiter.action === 'poll' && waiter.handshake === handshake) {
        establish(state);
        succeed(requestId);
        return;
    }
    fail(requestId, new Error(SUPERSEDED));
}

function succeed(requestId: string): void {
    const waiter = waiting.get(requestId);
    if (!waiter) return;
    waiting.delete(requestId);
    waiter.succeed();
}

function fail(requestId: string, error: unknown): void {
    const waiter = waiting.get(requestId);
    if (!waiter) return;
    waiting.delete(requestId);
    // A request whose listeners never landed cannot be answered, so that attempt goes with it.
    if (attaching && waiter.attempt === attaching.attempt) retire(attaching, error);
    waiter.fail(error);
}

function failAll(error: unknown): void {
    for (const [requestId] of [...waiting]) fail(requestId, error);
}

function closeAttempt(attempt: Attempt): void {
    attempt.cancelled = true;
    for (const stop of attempt.stoppers.splice(0)) stop();
}

function retire(opening: Opening, error: unknown): void {
    if (attaching === opening) attaching = null;
    closeAttempt(opening.attempt);
    for (const [requestId, waiter] of [...waiting]) {
        if (waiter.attempt === opening.attempt) fail(requestId, error);
    }
}

function isCount(value: unknown): boolean {
    return Number.isSafeInteger(value) && (value as number) >= 0;
}

/** One topic-local envelope check, because a bad payload must not reach the row or the mirror. */
function toState(payload: unknown): KnowledgeIndexState | null {
    const state = payload as Partial<KnowledgeIndexState> | null;
    if (!state || typeof state.ownerId !== 'string' || !state.ownerId) return null;
    if (!isCount(state.revision)) return null;
    const progress = state.progress;
    if (!progress || !isCount(progress.done) || !isCount(progress.total)) return null;
    if (typeof progress.phase !== 'string' || !PHASES.includes(progress.phase)) return null;
    if (progress.modelId !== null && typeof progress.modelId !== 'string') return null;
    return {
        ownerId: state.ownerId,
        revision: state.revision as number,
        progress: {
            phase: progress.phase as KnowledgeIndexPhase,
            modelId: progress.modelId as string | null,
            done: progress.done as number,
            total: progress.total as number,
        },
    };
}

function toAck(payload: unknown): { requestId: string; state: KnowledgeIndexState } | null {
    const reply = payload as Partial<KnowledgeIndexControlAckEvent> | null;
    if (!reply || typeof reply.requestId !== 'string' || !reply.requestId) return null;
    const state = toState(reply);
    return state ? { requestId: reply.requestId, state } : null;
}

async function register(from: number, attempt: Attempt): Promise<Attachment> {
    const label = getNativeWindowLabel();
    if (!label) throw new Error(WINDOW_UNNAMED);
    try {
        attempt.stoppers.push(
            await indexEvents.on(AppEvent.KNOWLEDGE_INDEX_PROGRESS, (payload) => {
                const state = toState(payload);
                if (state) onProgress(state, from, attempt);
            })
        );
        // A cancel that lands mid-registration must not open the next listener.
        if (attempt.cancelled) throw new Error(DETACHED);
        attempt.stoppers.push(
            await listenWindowEvent(label, AppEvent.KNOWLEDGE_INDEX_ACK, (payload) => {
                const ack = toAck(payload);
                if (ack) onAck(ack.requestId, ack.state, from, attempt);
            })
        );
        if (attempt.cancelled) throw new Error(DETACHED);
    } catch (error) {
        closeAttempt(attempt);
        throw error;
    }
    return { cycle: from, attempt };
}

function ensureAttached(from: number): Promise<Attachment> {
    if (attached?.cycle === from) return Promise.resolve(attached);
    if (attaching?.cycle === from) return attaching.promise;
    const attempt: Attempt = { cancelled: false, stoppers: [] };
    const promise = register(from, attempt).then(
        (entry) => {
            // A listener that lands after its cycle is gone is closed, never kept live.
            if (attempt.cancelled || cycle !== from) {
                closeAttempt(attempt);
                throw new Error(DETACHED);
            }
            if (attaching?.attempt === attempt) attaching = null;
            attached = entry;
            return entry;
        },
        (error: unknown) => {
            if (attaching?.attempt === attempt) attaching = null;
            throw error;
        }
    );
    attaching = { cycle: from, attempt, promise };
    return promise;
}

function detach(): void {
    cycle += 1;
    inFlight.clear();
    const open = attached;
    attached = null;
    if (open) closeAttempt(open.attempt);
    if (attaching) retire(attaching, new Error(DETACHED));
    failAll(new Error(DETACHED));
    owner = null;
    handshake = 0;
    pending.clear();
    mirrored = idleProgress;
}

function dispatch(request: KnowledgeIndexControlEvent): Promise<void> {
    return emitWindowEvent(OWNER_LABEL, AppEvent.KNOWLEDGE_INDEX_CONTROL, request);
}

function control(action: KnowledgeIndexControlAction): Promise<void> {
    // Nobody can hear the answer without a watcher, so the request must not leave.
    if (!watchers.size) return Promise.reject(new Error(DETACHED));
    const label = getNativeWindowLabel();
    if (!label) return Promise.reject(new Error(WINDOW_UNNAMED));
    const requestId = crypto.randomUUID();
    const request: KnowledgeIndexControlEvent = { action, requestId, from: label };
    return new Promise<void>((resolve, reject) => {
        let done = false;
        const timer = setTimeout(
            () => fail(requestId, new Error(OWNER_UNAVAILABLE)),
            CONTROL_TIMEOUT_MS
        );
        const waiter: Waiter = {
            action,
            attempt: null,
            handshake,
            succeed: () => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                resolve();
            },
            fail: (error: unknown) => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                reject(error);
            },
        };
        const opening = ensureAttached(cycle);
        waiter.attempt =
            attached?.cycle === cycle ? attached.attempt : (attaching?.attempt ?? null);
        waiting.set(requestId, waiter);
        // The request only leaves once this cycle can hear its answer.
        void opening.then(
            (entry) => {
                const current = waiting.get(requestId);
                if (!current) return;
                current.attempt = entry.attempt;
                void dispatch(request).catch((error: unknown) => fail(requestId, error));
            },
            (error: unknown) => fail(requestId, error)
        );
    });
}

/** One request per action at a time, so a repeated press cannot stack identical controls. */
async function send(action: KnowledgeIndexControlAction): Promise<void> {
    const running = inFlight.get(action);
    if (running) return running;
    const started = control(action);
    inFlight.set(action, started);
    try {
        await started;
    } finally {
        if (inFlight.get(action) === started) inFlight.delete(action);
    }
}

/** Shows the owning window's index state once that owner has answered one of our controls. */
export const knowledgeIndexTask = Object.freeze({
    progress: () => mirrored,
    subscribe(watcher: (progress: KnowledgeIndexProgress) => void): () => void {
        // The first watcher opens a new cycle; the rest join the one already attached.
        if (watchers.size === 0) cycle += 1;
        const from = cycle;
        watchers.add(watcher);
        void ensureAttached(from).catch(() => undefined);
        let released = false;
        return () => {
            if (released) return;
            released = true;
            watchers.delete(watcher);
            if (from !== cycle || watchers.size) return;
            detach();
        };
    },
    refresh: () => send('poll'),
    pause: () => send('pause'),
    resume: () => send('resume'),
});
