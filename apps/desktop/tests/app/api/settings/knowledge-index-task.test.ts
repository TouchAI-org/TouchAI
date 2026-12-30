import { emit, listen } from '@tauri-apps/api/event';
import { getTauriInvokeCalls, interceptTauriInvoke } from '@tests/utils/tauri';
import { flushPromises } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    AppEvent,
    type KnowledgeIndexControlAction,
    type KnowledgeIndexProgress,
    type KnowledgeIndexState,
} from '@/app/api/windows/eventContracts';
import { knowledgeIndexTask } from '@/app/bootstrap/knowledgeIndex';
import { knowledgeIndexProgress } from '@/modules/knowledge/public';

const idle: KnowledgeIndexProgress = { phase: 'idle', modelId: null, done: 0, total: 0 };
const building: KnowledgeIndexProgress = {
    phase: 'building',
    modelId: 'harrier-0.6b',
    done: 3,
    total: 10,
};
const paused: KnowledgeIndexProgress = {
    phase: 'paused',
    modelId: 'harrier-0.6b',
    done: 1,
    total: 10,
};
const ready: KnowledgeIndexProgress = {
    phase: 'ready',
    modelId: 'harrier-0.6b',
    done: 10,
    total: 10,
};

type Answer = (action: KnowledgeIndexControlAction) => KnowledgeIndexProgress | undefined;

const OWNER = 'test-owner';
let ownerRevision = 0;
// What the simulated owner holds right now, so a delayed answer cannot arrive as a newer version.
let ownerHeld: KnowledgeIndexState = { ownerId: OWNER, revision: 0, progress: idle };

function stateOf(
    progress: KnowledgeIndexProgress,
    revision: number,
    ownerId = OWNER
): KnowledgeIndexState {
    return { ownerId, revision, progress };
}

/** The owner's state moved, so its version moved with it; pushes and answers share that version. */
function nextProgress(progress: KnowledgeIndexProgress, ownerId = OWNER): KnowledgeIndexState {
    ownerRevision += 1;
    ownerHeld = stateOf(progress, ownerRevision, ownerId);
    return ownerHeld;
}

async function push(progress: KnowledgeIndexProgress): Promise<void> {
    await emitState(nextProgress(progress));
}

async function emitState(state: KnowledgeIndexState): Promise<void> {
    await emit(AppEvent.KNOWLEDGE_INDEX_PROGRESS, state);
}

/** A reply for a request the fixture itself did not handle, at the version named or next. */
async function answer(
    requestId: string,
    progress: KnowledgeIndexProgress,
    revision?: number
): Promise<void> {
    const state = revision === undefined ? nextProgress(progress) : stateOf(progress, revision);
    await answerState(requestId, state);
}

async function answerState(requestId: string, state: KnowledgeIndexState): Promise<void> {
    await emit(AppEvent.KNOWLEDGE_INDEX_ACK, { requestId, ...state });
}

interface ControlRequest {
    action: KnowledgeIndexControlAction;
    requestId: string;
    from: string;
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((done, fail) => {
        resolve = done;
        reject = fail;
    });
    return { promise, resolve, reject };
}

function payloadEvent(call: { payload: unknown }): string | undefined {
    return (call.payload as { event?: string } | undefined)?.event;
}

function listenCount(event: string): number {
    return getTauriInvokeCalls('plugin:event|listen').filter((call) => payloadEvent(call) === event)
        .length;
}

function unlistenCount(event: string): number {
    return getTauriInvokeCalls('plugin:event|unlisten').filter(
        (call) => payloadEvent(call) === event
    ).length;
}

/** Stands in for the owner window inside one test context, not a second WebView. */
async function recordControls(
    options: {
        ack?: boolean;
        answer?: Answer;
        hold?: boolean;
        initial?: KnowledgeIndexProgress;
        ownerId?: string;
    } = {}
) {
    const { ack = false, answer: produces, hold = false, initial, ownerId = OWNER } = options;
    if (initial) nextProgress(initial, ownerId);
    const requests: ControlRequest[] = [];
    const queued: (() => void)[] = [];
    const unlisten = await listen<ControlRequest>(
        AppEvent.KNOWLEDGE_INDEX_CONTROL,
        ({ payload }) => {
            requests.push(payload);
            // A poll reports what the owner holds; only a control that changes the task moves it.
            const produced = payload.action === 'poll' ? undefined : produces?.(payload.action);
            const state = produced ? nextProgress(produced, ownerId) : ownerHeld;
            // A control that moved the task publishes it first, exactly as the owner window would.
            if (produced) void emitState(state).catch(() => undefined);
            if (!ack) return;
            const reply = () =>
                void emit(AppEvent.KNOWLEDGE_INDEX_ACK, {
                    requestId: payload.requestId,
                    ...state,
                }).catch(() => undefined);
            if (hold) queued.push(reply);
            else reply();
        }
    );
    return {
        requests,
        actions: () => requests.map((request) => request.action),
        /** The id of one recorded request, so a test answers the request it means. */
        requestId: (index = 0) => {
            const request = requests[index];
            if (!request) throw new Error('no index control was recorded');
            return request.requestId;
        },
        /** The owner state a control was answered with, for a reply delivered out of order. */
        held: () => ownerHeld,
        /** Sends the acknowledgements held back by the `hold` option, oldest first. */
        release: () => queued.shift()?.(),
        unlisten,
    };
}

/** Tracks whether a promise settled without awaiting it, for the bounded-wait cases. */
function settledBy<T>(promise: Promise<T>) {
    const state = { settled: false };
    void promise.then(
        () => {
            state.settled = true;
        },
        () => {
            state.settled = true;
        }
    );
    return state;
}

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    ownerRevision = 0;
    ownerHeld = stateOf(idle, 0);
});

describe('given the settings window mirrors an index task it does not own', () => {
    it('user opens the index row when the window asks the owner for its state then control follows the answer', async () => {
        const owner = await recordControls({
            ack: true,
            initial: building,
            answer: () => paused,
        });
        const unsubscribe = knowledgeIndexTask.subscribe(() => undefined);
        try {
            await knowledgeIndexTask.refresh();
            expect(knowledgeIndexTask.progress()).toEqual(building);

            await knowledgeIndexTask.pause();
            expect(knowledgeIndexTask.progress()).toEqual(paused);
            expect(owner.actions()).toEqual(['poll', 'pause']);
            // Every control carries its own id, so a reply can only settle its own request.
            expect(new Set(owner.requests.map((request) => request.requestId)).size).toBe(2);
        } finally {
            unsubscribe();
            owner.unlisten();
        }
    });

    it('user watches the index row when the owner publishes state then this window keeps its own task idle', async () => {
        const seen: KnowledgeIndexProgress[] = [];
        const owner = await recordControls({ ack: true, initial: building });
        const unsubscribe = knowledgeIndexTask.subscribe((progress) => seen.push(progress));
        try {
            await knowledgeIndexTask.refresh();
            await push(paused);
            expect(knowledgeIndexTask.progress()).toEqual(paused);
            expect(seen).toEqual([building, paused]);
            // No reader was assembled here, so the task state this window owns stays idle.
            expect(knowledgeIndexProgress()).toEqual(idle);
        } finally {
            unsubscribe();
            owner.unlisten();
        }
    });

    it('user leaves the index row when the window stops listening then no later state is kept', async () => {
        const owner = await recordControls({ ack: true, initial: building });
        const unsubscribe = knowledgeIndexTask.subscribe(() => undefined);
        try {
            await knowledgeIndexTask.refresh();
            expect(knowledgeIndexTask.progress()).toEqual(building);
        } finally {
            unsubscribe();
            owner.unlisten();
        }
        await flushPromises();
        await push(ready);
        expect(knowledgeIndexTask.progress()).toEqual(idle);
    });

    it('user presses pause when the request cannot leave the window then the failure stays observable', async () => {
        const owner = await recordControls({ ack: true, answer: () => paused });
        const unsubscribe = knowledgeIndexTask.subscribe(() => undefined);
        let blockNextControl = true;
        interceptTauriInvoke((call, next) => {
            if (call.cmd === 'plugin:event|emit_to' && blockNextControl) {
                blockNextControl = false;
                throw new Error('native unavailable');
            }
            return next();
        });
        try {
            await expect(knowledgeIndexTask.pause()).rejects.toThrow('native unavailable');
            expect(knowledgeIndexTask.progress()).toEqual(idle);
            // The request never reached the owner, and nothing is left waiting for its answer.
            expect(owner.requests).toEqual([]);

            await knowledgeIndexTask.pause();
            expect(owner.actions()).toEqual(['pause']);
        } finally {
            unsubscribe();
            owner.unlisten();
        }
    });

    it('user presses pause when no owner answers then the wait is bounded and the row reports failure', async () => {
        const recorder = await recordControls();
        const unsubscribe = knowledgeIndexTask.subscribe(() => undefined);
        vi.useFakeTimers();
        try {
            const pending = knowledgeIndexTask.pause();
            const failure = expect(pending).rejects.toThrow('knowledge_index_owner_unavailable');
            await vi.advanceTimersByTimeAsync(5_000);
            await failure;
            expect(recorder.requests).toHaveLength(1);
            expect(knowledgeIndexTask.progress()).toEqual(idle);
        } finally {
            vi.useRealTimers();
            unsubscribe();
            recorder.unlisten();
        }
    });

    it('user presses pause when the reply channel could not be created then a later press registers once', async () => {
        const owner = await recordControls({ ack: true, initial: building });
        const seen: KnowledgeIndexProgress[] = [];
        let failAckListen = true;
        interceptTauriInvoke((call, next) => {
            if (
                call.cmd === 'plugin:event|listen' &&
                failAckListen &&
                payloadEvent(call) === AppEvent.KNOWLEDGE_INDEX_ACK
            ) {
                failAckListen = false;
                throw new Error('listener unavailable');
            }
            return next();
        });
        const unsubscribe = knowledgeIndexTask.subscribe((progress) => seen.push(progress));
        try {
            await flushPromises();
            // Without the reply channel the attach is rolled back, so no control may leave.
            expect(owner.requests).toEqual([]);
            expect(unlistenCount(AppEvent.KNOWLEDGE_INDEX_PROGRESS)).toBe(1);
            expect(listenCount(AppEvent.KNOWLEDGE_INDEX_PROGRESS)).toBe(1);

            await knowledgeIndexTask.pause();
            expect(owner.actions()).toEqual(['pause']);
            seen.length = 0;
            await push(paused);
            expect(seen).toEqual([paused]);
        } finally {
            unsubscribe();
            owner.unlisten();
        }
    });

    it('user presses pause when the reply listener never arrives then the whole control is bounded', async () => {
        const owner = await recordControls({ ack: true, initial: building });
        const gate = deferred<void>();
        let holdNextAckListen = true;
        interceptTauriInvoke((call, next) => {
            if (
                call.cmd === 'plugin:event|listen' &&
                holdNextAckListen &&
                payloadEvent(call) === AppEvent.KNOWLEDGE_INDEX_ACK
            ) {
                holdNextAckListen = false;
                return gate.promise.then(() => next());
            }
            return next();
        });
        const unsubscribe = knowledgeIndexTask.subscribe(() => undefined);
        vi.useFakeTimers();
        try {
            const pending = knowledgeIndexTask.refresh();
            await vi.advanceTimersByTimeAsync(0);
            const failure = expect(pending).rejects.toThrow('knowledge_index_owner_unavailable');
            await vi.advanceTimersByTimeAsync(5_000);
            await failure;
            expect(owner.requests).toEqual([]);
            expect(knowledgeIndexTask.progress()).toEqual(idle);
            // The aborted attempt closes what it registered, without waiting for the gate.
            expect(unlistenCount(AppEvent.KNOWLEDGE_INDEX_PROGRESS)).toBe(1);

            // A new request registers on its own and is answered while the old gate is still held.
            await expect(knowledgeIndexTask.refresh()).resolves.toBeUndefined();
            expect(knowledgeIndexTask.progress()).toEqual(building);
            expect(owner.actions()).toEqual(['poll']);

            gate.resolve();
            await vi.advanceTimersByTimeAsync(0);
            // A late listener of a retired attempt sends nothing and closes itself.
            expect(owner.requests).toHaveLength(1);
            expect(unlistenCount(AppEvent.KNOWLEDGE_INDEX_PROGRESS)).toBe(1);
            expect(unlistenCount(AppEvent.KNOWLEDGE_INDEX_ACK)).toBe(1);
        } finally {
            vi.useRealTimers();
            unsubscribe();
            await flushPromises();
            expect(unlistenCount(AppEvent.KNOWLEDGE_INDEX_ACK)).toBe(2);
            owner.unlisten();
        }
    });

    it('user presses pause then resume while the reply channel is still being created then both waits end together', async () => {
        const owner = await recordControls({ ack: true, initial: building });
        const gate = deferred<void>();
        let holdAckListen = true;
        interceptTauriInvoke((call, next) => {
            if (
                call.cmd === 'plugin:event|listen' &&
                holdAckListen &&
                payloadEvent(call) === AppEvent.KNOWLEDGE_INDEX_ACK
            ) {
                holdAckListen = false;
                return gate.promise.then(() => next());
            }
            return next();
        });
        vi.useFakeTimers();
        const unsubscribe = knowledgeIndexTask.subscribe(() => undefined);
        try {
            const first = knowledgeIndexTask.pause();
            await vi.advanceTimersByTimeAsync(200);
            const second = knowledgeIndexTask.resume();
            await vi.advanceTimersByTimeAsync(0);
            // Both waits ride one unfinished registration, so neither request has left the window.
            expect(owner.requests).toEqual([]);
            expect(listenCount(AppEvent.KNOWLEDGE_INDEX_ACK)).toBe(1);

            const unavailable = 'knowledge_index_owner_unavailable';
            const firstFailure = expect(first).rejects.toThrow(unavailable);
            const secondFailure = expect(second).rejects.toThrow(unavailable);
            // One deadline retires the attempt both waits ride, so neither is left behind.
            await vi.advanceTimersByTimeAsync(1_900);
            await Promise.all([firstFailure, secondFailure]);
            expect(owner.requests).toEqual([]);
            expect(unlistenCount(AppEvent.KNOWLEDGE_INDEX_PROGRESS)).toBe(1);

            // A new control registers on its own and is answered while the old gate is still held.
            await expect(knowledgeIndexTask.refresh()).resolves.toBeUndefined();
            expect(knowledgeIndexTask.progress()).toEqual(building);
            expect(owner.actions()).toEqual(['poll']);
            expect(listenCount(AppEvent.KNOWLEDGE_INDEX_ACK)).toBe(2);

            gate.reject(new Error('late listener failure'));
            await vi.advanceTimersByTimeAsync(0);
            // A registration of an older attempt cannot take the current one down with it.
            const ackListens = listenCount(AppEvent.KNOWLEDGE_INDEX_ACK);
            await push(paused);
            expect(knowledgeIndexTask.progress()).toEqual(paused);
            await expect(knowledgeIndexTask.refresh()).resolves.toBeUndefined();
            expect(listenCount(AppEvent.KNOWLEDGE_INDEX_ACK)).toBe(ackListens);
        } finally {
            vi.useRealTimers();
            unsubscribe();
            owner.unlisten();
        }
    });

    it('user answers a control when the separate state push is lost then the answer still lands', async () => {
        const owner = await recordControls({ ack: true, initial: building, answer: () => paused });
        let failPush = true;
        interceptTauriInvoke((call, next) => {
            if (
                failPush &&
                call.cmd === 'plugin:event|emit' &&
                payloadEvent(call) === AppEvent.KNOWLEDGE_INDEX_PROGRESS
            ) {
                failPush = false;
                throw new Error('push undelivered');
            }
            return next();
        });
        const unsubscribe = knowledgeIndexTask.subscribe(() => undefined);
        try {
            await knowledgeIndexTask.pause();
            // A lost state push cannot leave the row behind the control that was just answered.
            expect(knowledgeIndexTask.progress()).toEqual(paused);

            await push(building);
            expect(knowledgeIndexTask.progress()).toEqual(building);
        } finally {
            unsubscribe();
            owner.unlisten();
        }
    });

    it('user waits for pause when another request is answered late or twice then only its own reply settles it', async () => {
        const owner = await recordControls();
        const unsubscribe = knowledgeIndexTask.subscribe(() => undefined);
        try {
            const pending = knowledgeIndexTask.pause();
            await flushPromises();
            expect(owner.actions()).toEqual(['pause']);
            const state = settledBy(pending);

            await answer('stale-window:1', ready);
            await flushPromises();
            expect(state.settled).toBe(false);

            await answer(owner.requestId(), paused);
            await flushPromises();
            expect(state.settled).toBe(true);
            expect(knowledgeIndexTask.progress()).toEqual(paused);

            // A repeated reply nobody waits for belongs to nothing, not even at a newer version.
            await answerState(owner.requestId(), nextProgress(ready));
            await flushPromises();
            expect(knowledgeIndexTask.progress()).toEqual(paused);

            const again = knowledgeIndexTask.pause();
            await flushPromises();
            const pendingId = owner.requestId(1);
            const resend = settledBy(again);
            // A reply for a request nobody made vouches for nothing, even at a newer version.
            await answerState('unknown:request', nextProgress(ready));
            await flushPromises();
            expect(resend.settled).toBe(false);
            expect(knowledgeIndexTask.progress()).toEqual(paused);

            await answerState(pendingId, owner.held());
            await again;
            expect(knowledgeIndexTask.progress()).toEqual(ready);
        } finally {
            unsubscribe();
            owner.unlisten();
        }
    });

    it('user leaves the index row while a control is pending then the request fails and nothing stays open', async () => {
        const owner = await recordControls();
        const unsubscribe = knowledgeIndexTask.subscribe(() => undefined);
        const pending = knowledgeIndexTask.pause();
        await flushPromises();
        expect(owner.requests).toHaveLength(1);
        const requestId = owner.requestId();

        unsubscribe();
        await expect(pending).rejects.toThrow('knowledge_index_detached');

        // The abandoned reply and a later state change must not resurrect this window's row.
        await answer(requestId, paused);
        await push(paused);
        expect(knowledgeIndexTask.progress()).toEqual(idle);

        // Reopening starts a fresh cycle, and an older reply cannot settle its request.
        const reopened = knowledgeIndexTask.subscribe(() => undefined);
        try {
            const retry = knowledgeIndexTask.pause();
            await flushPromises();
            expect(owner.requests).toHaveLength(2);
            expect(owner.requestId(1)).not.toBe(requestId);
            const state = settledBy(retry);
            await answer(requestId, ready);
            await flushPromises();
            expect(state.settled).toBe(false);

            await answer(owner.requestId(1), paused);
            await retry;
            expect(knowledgeIndexTask.progress()).toEqual(paused);
        } finally {
            reopened();
        }
        owner.unlisten();
    });

    it('user leaves the index row while the listener is still being created then no control is sent', async () => {
        const recorder = await recordControls();
        const gate = deferred<void>();
        let holdListen = true;
        interceptTauriInvoke((call, next) => {
            if (call.cmd === 'plugin:event|listen' && holdListen) {
                return gate.promise.then(() => next());
            }
            return next();
        });
        const unsubscribe = knowledgeIndexTask.subscribe(() => undefined);
        const pending = knowledgeIndexTask.pause();
        await flushPromises();
        expect(recorder.requests).toEqual([]);

        // Releasing the row rejects the request while the listener is still suspended.
        unsubscribe();
        await expect(pending).rejects.toThrow('knowledge_index_detached');
        expect(recorder.requests).toEqual([]);

        holdListen = false;
        gate.resolve();
        await flushPromises();
        expect(recorder.requests).toEqual([]);
        // The late attachment is torn down instead of staying subscribed forever.
        expect(unlistenCount(AppEvent.KNOWLEDGE_INDEX_PROGRESS)).toBe(1);
        recorder.unlisten();
    });

    it('user reopens the row while the first listener is suspended then the old attach is closed', async () => {
        const owner = await recordControls({ ack: true, initial: building });
        const gate = deferred<void>();
        // Only the first generation waits, so the reopened cycle registers on its own.
        let suspended = true;
        interceptTauriInvoke((call, next) => {
            if (call.cmd === 'plugin:event|listen' && suspended) {
                return gate.promise.then(() => next());
            }
            return next();
        });
        const closed = knowledgeIndexTask.subscribe(() => undefined);
        await flushPromises();
        closed();
        suspended = false;
        const reopened = knowledgeIndexTask.subscribe(() => undefined);
        gate.resolve();
        await flushPromises();

        await push(paused);
        // The reopened cycle vouches for no owner yet, so a push is held and the row stays idle.
        expect(knowledgeIndexTask.progress()).toEqual(idle);
        expect(owner.requests).toEqual([]);
        // Its own answer establishes the owner, and the newest state held for it wins.
        await knowledgeIndexTask.refresh();
        expect(knowledgeIndexTask.progress()).toEqual(paused);
        expect(owner.actions()).toEqual(['poll']);
        // The suspended attach is torn down instead of staying subscribed forever.
        expect(unlistenCount(AppEvent.KNOWLEDGE_INDEX_PROGRESS)).toBe(1);
        expect(listenCount(AppEvent.KNOWLEDGE_INDEX_ACK)).toBe(1);
        reopened();
        owner.unlisten();
    });

    it('user reopens the row when a suspended attach then fails then the current listener is kept', async () => {
        const owner = await recordControls({ ack: true, initial: building });
        const gate = deferred<void>();
        let suspended = true;
        interceptTauriInvoke((call, next) => {
            if (call.cmd === 'plugin:event|listen' && suspended) {
                return gate.promise.then(() => next());
            }
            return next();
        });
        const closed = knowledgeIndexTask.subscribe(() => undefined);
        await flushPromises();
        closed();
        suspended = false;
        const reopened = knowledgeIndexTask.subscribe(() => undefined);
        await flushPromises();
        // The reopened cycle can already hear answers, so the old gate no longer holds it back.
        expect(listenCount(AppEvent.KNOWLEDGE_INDEX_PROGRESS)).toBe(2);
        expect(listenCount(AppEvent.KNOWLEDGE_INDEX_ACK)).toBe(1);

        gate.reject(new Error('late listener failure'));
        await flushPromises();

        // An older cycle failing must not make the current window register again.
        const ackListens = listenCount(AppEvent.KNOWLEDGE_INDEX_ACK);
        await expect(knowledgeIndexTask.refresh()).resolves.toBeUndefined();
        expect(listenCount(AppEvent.KNOWLEDGE_INDEX_ACK)).toBe(ackListens);
        expect(knowledgeIndexTask.progress()).toEqual(building);
        reopened();
        owner.unlisten();
    });

    it('user leaves the row when its listeners are slow to close then a late push is ignored', async () => {
        const owner = await recordControls({ ack: true, initial: building });
        const gate = deferred<void>();
        let holdUnlisten = true;
        interceptTauriInvoke((call, next) => {
            if (call.cmd === 'plugin:event|unlisten' && holdUnlisten) {
                holdUnlisten = false;
                return gate.promise.then(() => next());
            }
            return next();
        });
        const unsubscribe = knowledgeIndexTask.subscribe(() => undefined);
        try {
            await knowledgeIndexTask.refresh();
            expect(knowledgeIndexTask.progress()).toEqual(building);

            // The unlisten has not landed, so this push reaches a callback of the old cycle.
            unsubscribe();
            await push(paused);
            expect(knowledgeIndexTask.progress()).toEqual(idle);
        } finally {
            unsubscribe();
            gate.resolve();
            owner.unlisten();
        }
        await flushPromises();
        expect(unlistenCount(AppEvent.KNOWLEDGE_INDEX_PROGRESS)).toBe(1);
    });

    it('user presses pause twice in a row when the owner answers slowly then one request is in flight', async () => {
        const owner = await recordControls({
            ack: true,
            hold: true,
            initial: building,
            answer: () => paused,
        });
        const unsubscribe = knowledgeIndexTask.subscribe(() => undefined);
        try {
            const first = knowledgeIndexTask.pause();
            await flushPromises();
            const second = knowledgeIndexTask.pause();
            expect(owner.requests).toHaveLength(1);

            owner.release();
            await Promise.all([first, second]);
            // One request, one answer, and the state that answer carried is what the row shows.
            expect(owner.actions()).toEqual(['pause']);
            expect(knowledgeIndexTask.progress()).toEqual(paused);
        } finally {
            unsubscribe();
            owner.unlisten();
        }
    });
});

describe('given the owner tags its states with a version', () => {
    it('user waits for an answer while newer states arrive then the answer settles without rewinding', async () => {
        const owner = await recordControls();
        const seen: KnowledgeIndexProgress[] = [];
        const unsubscribe = knowledgeIndexTask.subscribe((progress) => seen.push(progress));
        try {
            const pending = knowledgeIndexTask.pause();
            await flushPromises();
            await push(building);
            await push(paused);
            // Held states are not shown, so nothing has reached the row before the answer.
            expect(seen).toEqual([]);
            expect(knowledgeIndexTask.progress()).toEqual(idle);
            // The owner answers with the version it held when the control arrived.
            await answerState(owner.requestId(), stateOf(building, 1));
            await pending;
            expect(knowledgeIndexTask.progress()).toEqual(paused);
            expect(seen).toEqual([building, paused]);
        } finally {
            unsubscribe();
            owner.unlisten();
        }
    });

    it('user sees the newest state when an answer and a push cross then the older push is dropped', async () => {
        const owner = await recordControls({ ack: true, answer: () => paused });
        const unsubscribe = knowledgeIndexTask.subscribe(() => undefined);
        try {
            await push(building);
            await knowledgeIndexTask.pause();
            expect(knowledgeIndexTask.progress()).toEqual(paused);
            // A push that left the owner before its answer cannot move the row back.
            await emitState(stateOf(ready, 1));
            expect(knowledgeIndexTask.progress()).toEqual(paused);
        } finally {
            unsubscribe();
            owner.unlisten();
        }
    });

    it('user reopens the row when a newer state arrives before the first answer then the answer keeps it', async () => {
        const owner = await recordControls();
        const seen: KnowledgeIndexProgress[] = [];
        const unsubscribe = knowledgeIndexTask.subscribe((progress) => seen.push(progress));
        try {
            const pending = knowledgeIndexTask.refresh();
            await flushPromises();
            await emitState(stateOf(building, 4));
            // A state from an owner this window has not heard from is held, never shown.
            expect(knowledgeIndexTask.progress()).toEqual(idle);
            expect(seen).toEqual([]);

            await answerState(owner.requestId(), stateOf(idle, 3));
            await pending;
            // The answer establishes the owner, and the newer held state wins over it.
            expect(knowledgeIndexTask.progress()).toEqual(building);
        } finally {
            unsubscribe();
            owner.unlisten();
        }
    });

    it('user keeps the row open when the owner restarts with fresh versions then only its answer switches', async () => {
        const owner = await recordControls();
        const unsubscribe = knowledgeIndexTask.subscribe(() => undefined);
        try {
            const first = knowledgeIndexTask.refresh();
            await flushPromises();
            await answerState(owner.requestId(), stateOf(paused, 5, 'owner-old'));
            await first;
            expect(knowledgeIndexTask.progress()).toEqual(paused);

            // A restarted owner restarts its versions, so its push alone proves nothing.
            await emitState(stateOf(ready, 1, 'owner-new'));
            expect(knowledgeIndexTask.progress()).toEqual(paused);

            const second = knowledgeIndexTask.refresh();
            await flushPromises();
            await answerState(owner.requestId(1), stateOf(ready, 1, 'owner-new'));
            await second;
            expect(knowledgeIndexTask.progress()).toEqual(ready);

            // An answer for a request nobody made vouches for a stranger and changes nothing.
            await answerState('unknown:request', stateOf(building, 9, 'owner-stranger'));
            await emitState(stateOf(building, 9, 'owner-stranger'));
            expect(knowledgeIndexTask.progress()).toEqual(ready);
        } finally {
            unsubscribe();
            owner.unlisten();
        }
    });
    it('user waits for a pause when a poll already confirmed another owner then the late answer cannot switch back', async () => {
        const owner = await recordControls();
        const unsubscribe = knowledgeIndexTask.subscribe(() => undefined);
        try {
            const stale = knowledgeIndexTask.pause();
            await flushPromises();
            const staleRequestId = owner.requestId();

            const moved = knowledgeIndexTask.refresh();
            await flushPromises();
            await answerState(owner.requestId(1), stateOf(ready, 1, 'owner-new'));
            await moved;
            expect(knowledgeIndexTask.progress()).toEqual(ready);

            // The abandoned request belongs to a vouched owner this window no longer follows.
            const state = settledBy(stale);
            await answerState(staleRequestId, stateOf(paused, 9, OWNER));
            await flushPromises();
            expect(state.settled).toBe(true);
            expect(knowledgeIndexTask.progress()).toEqual(ready);
            await expect(stale).rejects.toThrow('knowledge_index_owner_superseded');

            // A superseded failure is recoverable: a poll reads the owner, then controls follow it.
            const poll = knowledgeIndexTask.refresh();
            await flushPromises();
            await answerState(owner.requestId(2), stateOf(building, 2, 'owner-new'));
            await poll;
            expect(knowledgeIndexTask.progress()).toEqual(building);

            const resumed = knowledgeIndexTask.resume();
            await flushPromises();
            await answerState(owner.requestId(3), stateOf(ready, 3, 'owner-new'));
            await resumed;
            expect(knowledgeIndexTask.progress()).toEqual(ready);
        } finally {
            unsubscribe();
            owner.unlisten();
        }
    });

    it('user waits for a poll when a control already confirmed a new owner then the late read cannot switch back', async () => {
        const owner = await recordControls();
        const unsubscribe = knowledgeIndexTask.subscribe(() => undefined);
        try {
            const stale = knowledgeIndexTask.refresh();
            await flushPromises();
            const staleRequestId = owner.requestId();

            const moved = knowledgeIndexTask.pause();
            await flushPromises();
            await answerState(owner.requestId(1), stateOf(ready, 1, 'owner-new'));
            await moved;
            expect(knowledgeIndexTask.progress()).toEqual(ready);

            // Only a read of the current handshake may name a new owner, so this one is spent.
            const state = settledBy(stale);
            await answerState(staleRequestId, stateOf(paused, 9, OWNER));
            await flushPromises();
            expect(state.settled).toBe(true);
            expect(knowledgeIndexTask.progress()).toEqual(ready);
            await expect(stale).rejects.toThrow('knowledge_index_owner_superseded');
        } finally {
            unsubscribe();
            owner.unlisten();
        }
    });

    it('user follows a confirmed owner when an answer nobody waited for carries a newer version then the row does not move', async () => {
        const owner = await recordControls({ ack: true, initial: building });
        const unsubscribe = knowledgeIndexTask.subscribe(() => undefined);
        try {
            await knowledgeIndexTask.refresh();
            expect(knowledgeIndexTask.progress()).toEqual(building);

            // A version orders states of one owner, so a stranger cannot jump ahead.
            await answerState('ghost:request', stateOf(ready, 999, 'owner-other'));
            expect(knowledgeIndexTask.progress()).toEqual(building);
            await emitState(stateOf(ready, 999, 'owner-other'));
            expect(knowledgeIndexTask.progress()).toEqual(building);
        } finally {
            unsubscribe();
            owner.unlisten();
        }
    });
});

describe('given the index topics carry payloads this window cannot trust', () => {
    const malformed: [string, unknown][] = [
        ['no owner', stateOf(building, 1, '')],
        ['a negative version', stateOf(building, -1)],
        ['a fractional version', { ownerId: OWNER, revision: 1.5, progress: building }],
        ['no counts', { ownerId: OWNER, revision: 1, progress: { phase: 'building' } }],
        ['a negative count', { ownerId: OWNER, revision: 1, progress: { ...building, done: -2 } }],
        [
            'an unknown phase',
            { ownerId: OWNER, revision: 1, progress: { ...building, phase: 'x' } },
        ],
        ['no progress', { ownerId: OWNER, revision: 1 }],
    ];

    it.each(malformed)(
        'user watches the row when the owner pushes %s then nothing is shown or held',
        async (_name, payload) => {
            const seen: KnowledgeIndexProgress[] = [];
            const unsubscribe = knowledgeIndexTask.subscribe((progress) => seen.push(progress));
            try {
                await flushPromises();
                await emit(AppEvent.KNOWLEDGE_INDEX_PROGRESS, payload);
                await flushPromises();
                expect(knowledgeIndexTask.progress()).toEqual(idle);
                expect(seen).toEqual([]);
            } finally {
                unsubscribe();
            }
        }
    );

    it('user waits for an answer when the reply carries a state this window cannot trust then the wait stays bounded', async () => {
        const owner = await recordControls();
        const unsubscribe = knowledgeIndexTask.subscribe(() => undefined);
        vi.useFakeTimers();
        try {
            const pending = knowledgeIndexTask.pause();
            await vi.advanceTimersByTimeAsync(0);
            const failure = expect(pending).rejects.toThrow('knowledge_index_owner_unavailable');

            await answerState(owner.requestId(), stateOf(building, Number.NaN));
            await vi.advanceTimersByTimeAsync(0);
            expect(knowledgeIndexTask.progress()).toEqual(idle);

            await vi.advanceTimersByTimeAsync(5_000);
            await failure;
            expect(owner.requests).toHaveLength(1);
        } finally {
            vi.useRealTimers();
            unsubscribe();
            owner.unlisten();
        }
    });
});

describe('given a fresh module instance replaces the settings window script', () => {
    it('user reopens the row as a new instance then an older request id is ignored', async () => {
        const owner = await recordControls();
        const before = knowledgeIndexTask;
        const close = before.subscribe(() => undefined);
        const stale = before.pause();
        await flushPromises();
        close();
        void stale.catch(() => undefined);
        const oldRequestId = owner.requestId();

        vi.resetModules();
        const { knowledgeIndexTask: after } = await import('@/app/bootstrap/knowledgeIndex');
        expect(after).not.toBe(before);
        const reopen = after.subscribe(() => undefined);
        const retry = after.pause();
        await flushPromises();
        expect(owner.requests).toHaveLength(2);
        // A counter would restart at the same value in a new instance; a generated id cannot.
        expect(owner.requestId(1)).not.toBe(oldRequestId);

        const state = settledBy(retry);
        await answer(oldRequestId, ready);
        await flushPromises();
        expect(state.settled).toBe(false);

        await answer(owner.requestId(1), paused);
        await retry;
        expect(after.progress()).toEqual(paused);
        reopen();
        owner.unlisten();
    });
});
