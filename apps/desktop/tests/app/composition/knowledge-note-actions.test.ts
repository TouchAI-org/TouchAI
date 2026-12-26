import { mockTauriCommand } from '@tests/utils/tauri';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    rows: new Map<string, Record<string, unknown>>(),
    reads: 0,
    dropOnSecondRead: false,
    failWith: null as unknown,
    options: undefined as Record<string, unknown> | undefined,
}));

vi.mock('@/modules/knowledge/store.io', () => ({
    createKnowledgeStore: () => ({
        findByIdentity: async () => undefined,
        getById: async (id: string) => {
            state.reads += 1;
            // The second read is the composition re-read after a lost compare-and-set.
            if (state.dropOnSecondRead && state.reads === 2) state.rows.delete(id);
            return state.rows.get(id);
        },
        search: async () => [...state.rows.values()],
        listAll: async () => [...state.rows.values()],
        remove: async (id: string) => {
            if (state.failWith) throw state.failWith;
            const existed = state.rows.has(id);
            state.rows.delete(id);
            return existed;
        },
        updateNote: async (id: string, note: string | null, expectedNote: string | null) => {
            if (state.failWith) throw state.failWith;
            const row = state.rows.get(id);
            if (!row || row.note !== expectedNote) return undefined;
            const updated = { ...row, note };
            state.rows.set(id, updated);
            return updated;
        },
        insertIfAbsent: async (input: Record<string, unknown>) => {
            const item = { id: 'a', note: null, ...input };
            state.rows.set('a', item);
            return { item, created: true };
        },
    }),
}));

vi.mock('@/modules/search', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/modules/search')>();
    return {
        ...actual,
        createSearchHost: (options: Record<string, unknown>) => {
            state.options = options;
            return actual.createSearchHost(options as never);
        },
    };
});

import { assembleSearchWindow } from '@/app/composition/search';

type NotePort = (
    id: string,
    note: string | null,
    expectedNote: string | null
) => Promise<{ status: string; item?: { note: string | null; contentHash: string | null } }>;
type ReadPort = (id: string) => Promise<{ note: string | null; contentHash: string | null } | null>;
type RemovePort = (id: string) => Promise<boolean>;

function ports() {
    if (!state.options) throw new Error('the search window assembled no host');
    return {
        updateKnowledgeNote: state.options.updateKnowledgeNote as NotePort,
        readKnowledge: state.options.readKnowledge as ReadPort,
        removeKnowledge: state.options.removeKnowledge as RemovePort,
    };
}

function savedRow(id: string, note: string | null) {
    state.rows.set(id, {
        id,
        site_instance: 'linux.do',
        object_key: `topic:${id}`,
        target_key: 'whole',
        title: `资料 ${id}`,
        author: null,
        body: '正文',
        body_origin: null,
        content_hash: null,
        note,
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
    });
}

const windows: ReturnType<typeof assembleSearchWindow>[] = [];

beforeEach(() => {
    mockTauriCommand('knowledge_model_status', []);
});

afterEach(() => {
    windows.splice(0).forEach((window) => window.dispose());
    state.rows.clear();
    state.options = undefined;
    state.reads = 0;
    state.dropOnSecondRead = false;
    state.failWith = null;
});

function assemble() {
    const window = assembleSearchWindow();
    windows.push(window);
    return window;
}

describe('given the search window owns the note and delete ports of the saved item card', () => {
    it('user saves a note and receives the stored row with the fingerprint a read gives', async () => {
        savedRow('a', null);
        assemble();
        const updated = await ports().updateKnowledgeNote('a', '我的笔记', null);
        expect(updated.status).toBe('updated');
        expect(updated.item?.note).toBe('我的笔记');
        const read = await ports().readKnowledge('a');
        expect(read?.contentHash).toBe(updated.item?.contentHash);
        expect(read?.contentHash).not.toBeNull();
    });

    it('user saves over a note that moved and receives the row that is stored now', async () => {
        savedRow('a', '别处写的');
        assemble();
        const result = await ports().updateKnowledgeNote('a', '我写的', '旧的');
        expect(result.status).toBe('conflict');
        expect(result.item?.note).toBe('别处写的');
    });

    it('user saves a note of an item that is gone and is told it is unavailable', async () => {
        savedRow('a', null);
        assemble();
        const missing = await ports().updateKnowledgeNote('zz', '我写的', null);
        expect(missing.status).toBe('unavailable');
        expect(missing.item).toBeUndefined();
    });

    it('user saves a note while the item is deleted and is told it is unavailable', async () => {
        savedRow('a', '别处写的');
        assemble();
        state.reads = 0;
        state.dropOnSecondRead = true;
        const result = await ports().updateKnowledgeNote('a', '我写的', '旧的');
        expect(result.status).toBe('unavailable');
    });

    it('user saves a note while storage fails and the failure is not reported as deleted', async () => {
        savedRow('a', null);
        assemble();
        state.failWith = new Error('SQLITE_BUSY');
        await expect(ports().updateKnowledgeNote('a', '我写的', null)).rejects.toThrow(
            'SQLITE_BUSY'
        );
        expect(state.rows.get('a')).toBeDefined();
    });

    it('user deletes an item and a second delete reports it as already gone', async () => {
        savedRow('a', null);
        assemble();
        expect(await ports().removeKnowledge('a')).toBe(true);
        expect(await ports().removeKnowledge('a')).toBe(false);
    });

    it('user deletes while storage fails and the failure is not reported as deleted', async () => {
        savedRow('a', null);
        assemble();
        state.failWith = new Error('SQLITE_BUSY');
        await expect(ports().removeKnowledge('a')).rejects.toThrow('SQLITE_BUSY');
        expect(state.rows.get('a')).toBeDefined();
    });
});
