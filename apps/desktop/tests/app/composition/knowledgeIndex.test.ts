import { emit, listen } from '@tauri-apps/api/event';
import { interceptTauriInvoke } from '@tests/utils/tauri';
import { flushPromises } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { knowledgeIndexTask } from '@/app/bootstrap/knowledgeIndex';
import { hostKnowledgeIndex } from '@/app/composition/knowledgeIndex';
import { log } from '@/platform/diagnostics';

import type {
    KnowledgeIndexControlAckEvent,
    KnowledgeIndexControlEvent,
    KnowledgeIndexProgress,
    KnowledgeIndexState,
} from '../../../src/app/api/windows/eventContracts';
import type { KnowledgeItemSnapshot } from '../../../src/modules/knowledge/contracts';
import {
    createKnowledgeSemanticReader,
    knowledgeIndexProgress,
    type KnowledgeSemanticSource,
} from '../../../src/modules/knowledge/semantic';

const PROGRESS = 'knowledge-index:progress';
const CONTROL = 'knowledge-index:control';
const ACK = 'knowledge-index:ack';

let requests = 0;

function nextRequestId(): string {
    requests += 1;
    return `test:${requests}`;
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => (resolve = done));
    return { promise, resolve };
}

function savedItem(id: string): KnowledgeItemSnapshot {
    return {
        id,
        site_instance: 'linux.do',
        object_key: `topic:${id}`,
        target_key: 'whole',
        title: `资料 ${id}`,
        author: null,
        body: '正文',
        body_origin: null,
        content_hash: null,
        note: null,
        coverage: 'full',
        open_url: `https://linux.do/t/${id}`,
        open_precision: 'exact',
        selector_kind: null,
        selector_value: null,
        original_path: null,
        original_mime: null,
        original_bytes: null,
        original_sha256: null,
        saved_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-01T00:00:00.000Z',
    };
}

/** Client half of the contract, kept in the order the messages actually arrive. */
async function recordBus() {
    const trail: string[] = [];
    const states: KnowledgeIndexState[] = [];
    const acks: KnowledgeIndexControlAckEvent[] = [];
    const stopProgress = await listen<KnowledgeIndexState>(PROGRESS, ({ payload }) => {
        states.push(payload);
        trail.push(`progress:${payload.progress.phase}`);
    });
    const stopAck = await listen<KnowledgeIndexControlAckEvent>(ACK, ({ payload }) => {
        acks.push(payload);
        trail.push(`ack:${payload.requestId}`);
    });
    return {
        trail,
        states,
        acks,
        get progress() {
            return states.map((state) => state.progress);
        },
        /** The state the host answered this request with, which is what the client applies. */
        answer: (requestId: string) => {
            const ack = acks.find((entry) => entry.requestId === requestId);
            if (!ack) throw new Error(`no acknowledgement for ${requestId}`);
            return ack.progress;
        },
        unlisten: () => {
            stopProgress();
            stopAck();
        },
    };
}

function corpusSource(overrides: Partial<KnowledgeSemanticSource> = {}): KnowledgeSemanticSource {
    return {
        resolveModelId: async () => 'granite-97m',
        listItems: async () => [savedItem('a')],
        embed: async (_model, texts) => texts.map(() => [1, 0]),
        loadIndex: async () => null,
        saveIndex: async () => undefined,
        ...overrides,
    };
}

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('given the index task is hosted by the window that assembled search', () => {
    it('another window receives this window build state through the event contract', async () => {
        const reader = createKnowledgeSemanticReader(corpusSource());
        const host = hostKnowledgeIndex();
        const bus = await recordBus();
        try {
            await reader.warm();
            await flushPromises();
            expect(bus.progress.map((state) => state.phase)).toContain('building');
            expect(bus.progress.at(-1)).toEqual({
                phase: 'ready',
                modelId: 'granite-97m',
                done: 1,
                total: 1,
            });
            // One owner tags every push, and its version only ever moves forward.
            expect(new Set(bus.states.map((state) => state.ownerId)).size).toBe(1);
            expect(bus.states.map((state) => state.revision)).toEqual(
                bus.states.map((_, index) => index + 1)
            );
        } finally {
            host();
            bus.unlisten();
            reader.dispose();
        }
    });

    it('another window pauses and continues this window task and gets the state back', async () => {
        const gate = deferred<void>();
        const corpus = Array.from({ length: 20 }, (_, index) => savedItem(`${index}`));
        const reader = createKnowledgeSemanticReader(
            corpusSource({
                listItems: async () => corpus,
                embed: async (_model, texts) => {
                    await gate.promise;
                    return texts.map(() => [1, 0]);
                },
            })
        );
        const host = hostKnowledgeIndex();
        const bus = await recordBus();
        try {
            void reader.warm().catch(() => undefined);
            await flushPromises();
            expect(knowledgeIndexProgress().phase).toBe('building');

            const paused = nextRequestId();
            await emit(CONTROL, {
                action: 'pause',
                requestId: paused,
                from: 'main',
            } satisfies KnowledgeIndexControlEvent);
            await flushPromises();
            expect(knowledgeIndexProgress().phase).toBe('paused');
            // The acknowledgement carries the state the control produced, whatever else was pushed.
            expect(bus.answer(paused).phase).toBe('paused');

            const resumed = nextRequestId();
            await emit(CONTROL, {
                action: 'resume',
                requestId: resumed,
                from: 'main',
            } satisfies KnowledgeIndexControlEvent);
            gate.resolve();
            await reader.warm();
            await flushPromises();
            expect(bus.progress.at(-1)?.phase).toBe('ready');
            // The answer reports what the owner knew then; the build publishes the rest.
            expect(bus.answer(resumed).phase).toBe('paused');
        } finally {
            gate.resolve();
            host();
            bus.unlisten();
            reader.dispose();
        }
    });

    it('a poll gets the current state even when nothing has changed since the last publish', async () => {
        const reader = createKnowledgeSemanticReader(corpusSource());
        const host = hostKnowledgeIndex();
        const bus = await recordBus();
        try {
            await reader.warm();
            await flushPromises();
            const before = bus.progress.length;
            const requestId = nextRequestId();
            await emit(CONTROL, {
                action: 'poll',
                requestId,
                from: 'main',
            } satisfies KnowledgeIndexControlEvent);
            await flushPromises();
            // The answer carries the state, so a poll needs no extra push to be current.
            expect(bus.progress.length).toBe(before);
            expect(bus.answer(requestId)).toEqual(knowledgeIndexProgress());
            expect(bus.trail.at(-1)).toBe(`ack:${requestId}`);
            // Polling reads the current version; only a real publish may raise it.
            expect(bus.acks.at(-1)?.revision).toBe(before);
        } finally {
            host();
            bus.unlisten();
            reader.dispose();
        }
    });

    it('a restarted host answers as a new owner so old versions cannot be read as a rewind', async () => {
        const reader = createKnowledgeSemanticReader(corpusSource());
        const first = hostKnowledgeIndex();
        const bus = await recordBus();
        try {
            await reader.warm();
            await flushPromises();
            const before = bus.states.at(-1);
            expect(before).toBeDefined();
            first();
            const next = hostKnowledgeIndex();
            await flushPromises();
            const requestId = nextRequestId();
            await emit(CONTROL, {
                action: 'poll',
                requestId,
                from: 'main',
            } satisfies KnowledgeIndexControlEvent);
            await flushPromises();
            const answer = bus.acks.find((ack) => ack.requestId === requestId);
            // A new owner restarts its versions, so the client never sees this as going back.
            expect(answer?.ownerId).not.toBe(before?.ownerId);
            expect(answer?.revision).toBe(0);
            next();
        } finally {
            bus.unlisten();
            reader.dispose();
        }
    });

    it('stopping the host silences this window so a client keeps the status it already read', async () => {
        const reader = createKnowledgeSemanticReader(corpusSource());
        const host = hostKnowledgeIndex();
        const bus = await recordBus();
        try {
            await reader.warm();
            await flushPromises();
            host();
            const settled = bus.trail.length;
            reader.invalidate('content');
            await reader.warm();
            await flushPromises();
            expect(bus.trail.length).toBe(settled);
        } finally {
            bus.unlisten();
            reader.dispose();
        }
    });

    it('a request reaching the host after it stopped gets no acknowledgement', async () => {
        const reader = createKnowledgeSemanticReader(corpusSource());
        const host = hostKnowledgeIndex();
        const bus = await recordBus();
        const requestId = nextRequestId();
        try {
            host();
            await emit(CONTROL, {
                action: 'pause',
                requestId,
                from: 'main',
            } satisfies KnowledgeIndexControlEvent);
            await flushPromises();
            expect(bus.trail).toEqual([]);
            expect(knowledgeIndexProgress().phase).not.toBe('paused');
        } finally {
            bus.unlisten();
            reader.dispose();
        }
    });

    it('this window reports a control listener it could not register instead of ignoring controls', async () => {
        const reported = vi.spyOn(log, 'error').mockImplementation(() => undefined);
        // The host registers its single listener first, so the first listen is the one to break.
        let failListen = true;
        interceptTauriInvoke((call, next) => {
            if (call.cmd === 'plugin:event|listen' && failListen) {
                failListen = false;
                throw new Error('listener unavailable');
            }
            return next();
        });
        const reader = createKnowledgeSemanticReader(corpusSource());
        const host = hostKnowledgeIndex();
        const bus = await recordBus();
        try {
            await flushPromises();
            expect(reported).toHaveBeenCalledWith(
                '[KnowledgeIndex] Index control listener unavailable:',
                expect.any(Error)
            );

            const requestId = nextRequestId();
            await emit(CONTROL, {
                action: 'pause',
                requestId,
                from: 'main',
            } satisfies KnowledgeIndexControlEvent);
            await flushPromises();
            expect(bus.trail).toEqual([]);
        } finally {
            host();
            bus.unlisten();
            reader.dispose();
            vi.restoreAllMocks();
        }
    });

    it('a control with an unknown action, no request id or another source gets no answer', async () => {
        const reader = createKnowledgeSemanticReader(corpusSource());
        const host = hostKnowledgeIndex();
        const bus = await recordBus();
        try {
            await reader.warm();
            await flushPromises();
            const held = { ...knowledgeIndexProgress() };
            const published = bus.progress.length;
            await emit(CONTROL, { action: 'delete', requestId: nextRequestId(), from: 'main' });
            await emit(CONTROL, { action: 'pause', requestId: '', from: 'main' });
            await emit(CONTROL, { action: 'pause', requestId: nextRequestId(), from: 'preview' });
            await flushPromises();
            // Nothing is answered, and no reply is delivered to a window outside this contract.
            expect(bus.acks).toEqual([]);
            // A request the contract refuses cannot move the task it asked about.
            expect(knowledgeIndexProgress()).toEqual(held);
            expect(bus.progress.length).toBe(published);
        } finally {
            host();
            bus.unlisten();
            reader.dispose();
        }
    });
});

describe('given the owner host and the settings client run in one test context', () => {
    // One process, so this proves the contract between the halves rather than two WebViews.
    it('user presses pause in the index row while the owner is building then the owner task pauses', async () => {
        const gate = deferred<void>();
        const corpus = Array.from({ length: 20 }, (_, index) => savedItem(`${index}`));
        const reader = createKnowledgeSemanticReader(
            corpusSource({
                listItems: async () => corpus,
                embed: async (_model, texts) => {
                    await gate.promise;
                    return texts.map(() => [1, 0]);
                },
            })
        );
        const host = hostKnowledgeIndex();
        const seen: KnowledgeIndexProgress[] = [];
        const unsubscribe = knowledgeIndexTask.subscribe((progress) => seen.push(progress));
        try {
            void reader.warm().catch(() => undefined);
            await flushPromises();
            await knowledgeIndexTask.refresh();
            expect(knowledgeIndexTask.progress().phase).toBe('building');

            await knowledgeIndexTask.pause();
            expect(knowledgeIndexProgress().phase).toBe('paused');
            expect(knowledgeIndexTask.progress().phase).toBe('paused');
            expect(seen.at(-1)?.phase).toBe('paused');

            await knowledgeIndexTask.resume();
            gate.resolve();
            await reader.warm();
            await flushPromises();
            expect(knowledgeIndexTask.progress().phase).toBe('ready');
            expect(seen.at(-1)?.phase).toBe('ready');
        } finally {
            gate.resolve();
            unsubscribe();
            host();
            reader.dispose();
        }
    });

    it('user presses pause after the owner stopped serving the index then the press fails plainly', async () => {
        const reader = createKnowledgeSemanticReader(corpusSource());
        const host = hostKnowledgeIndex();
        const unsubscribe = knowledgeIndexTask.subscribe(() => undefined);
        try {
            await reader.warm();
            await knowledgeIndexTask.refresh();
            expect(knowledgeIndexTask.progress().phase).toBe('ready');

            host();
            vi.useFakeTimers();
            const pending = knowledgeIndexTask.pause();
            const failure = expect(pending).rejects.toThrow('knowledge_index_owner_unavailable');
            await vi.advanceTimersByTimeAsync(5_000);
            await failure;
            // A request nobody answered changed nothing: the owner is still on its old phase.
            expect(knowledgeIndexProgress().phase).toBe('ready');
        } finally {
            vi.useRealTimers();
            unsubscribe();
            reader.dispose();
        }
    });
});
