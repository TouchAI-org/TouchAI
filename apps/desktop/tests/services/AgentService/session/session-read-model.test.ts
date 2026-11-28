import {
    closeTestDatabases,
    openMigratedDatabase,
    routeQueriesTo,
} from '@tests/database/sqliteHarness';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
    findUnsupportedSessionAttachmentTypes,
    loadSessionTransportMessages,
} from '@/app/workflows/agent/historyTransport';
import { createSessionReadModel } from '@/modules/agent/history/read.io';

describe('given a conversation being read for a new request', () => {
    let database: ReturnType<typeof openMigratedDatabase>;
    beforeEach(() => {
        database = openMigratedDatabase();
        routeQueriesTo(database);
        database.exec(`
            INSERT INTO sessions(id, session_id, title, model) VALUES (7, 'seven', 'Seven', 'test'), (8, 'eight', 'Eight', 'test');
            INSERT INTO messages(id, session_id, role) VALUES (1, 7, 'user'), (2, 8, 'user');
            INSERT INTO message_parts(message_id, type, content, sort_order) VALUES (1, 'text', 'Original', 0), (2, 'text', 'Other session', 0);
        `);
    });
    afterEach(closeTestDatabases);

    it('user gets the same history snapshot for capability checking and sending despite a later edit', async () => {
        const readModel = createSessionReadModel();
        await findUnsupportedSessionAttachmentTypes({
            sessionId: 7,
            capabilities: { supportsImages: false, supportsFiles: false },
            readModel,
        });
        database.exec("UPDATE message_parts SET content='Edited' WHERE message_id=1");
        expect(await loadSessionTransportMessages({ sessionId: 7, readModel })).toEqual([
            expect.objectContaining({ content: 'Original' }),
        ]);
        expect(await loadSessionTransportMessages({ sessionId: 7 })).toEqual([
            expect.objectContaining({ content: 'Edited' }),
        ]);
    });

    it('user reads concurrently and gets one consistent snapshot isolated from other sessions', async () => {
        const readModel = createSessionReadModel();
        const [first, second] = await Promise.all([
            readModel.getContext(7),
            readModel.getContext(7),
        ]);
        expect(first).toBe(second);
        expect((await readModel.getMessages(8))[0]?.parts[0]?.content).toBe('Other session');
    });

    it('user restores model context with the saved tool attachment and keeps usage diagnostics in history', async () => {
        database.exec(`
            INSERT INTO messages(id, session_id, role) VALUES (3, 7, 'tool_call'), (4, 7, 'assistant');
            INSERT INTO attachments(id, hash, type, original_name, origin_path)
            VALUES (1, 'fixture-hash', 'file', 'notes.txt', '/stored/notes.txt');
            INSERT INTO message_parts(message_id, type, content, data, sort_order) VALUES
                (3, 'attachment', '', '{"attachmentId":1,"originPath":"/notes.txt","toolCallId":"call-1","toolKind":"builtin"}', 2),
                (3, 'text', 'Reading notes', '{}', 0),
                (3, 'tool_call', '', '{"toolCallId":"call-1","toolKind":"builtin","tool_id":"read","input":"{}","output":"Found notes"}', 1),
                (4, 'llm_call', '', '{"timing":{"durationMs":40}}', 0);
        `);

        const rows = await createSessionReadModel().getMessages(7);
        expect(rows.map(({ id }) => id)).toEqual([1, 3, 4]);
        expect(rows[1]?.parts.map(({ type }) => type)).toEqual(['text', 'tool_call', 'attachment']);
        expect(rows[1]?.attachments).toMatchObject([
            {
                id: 1,
                original_name: 'notes.txt',
                origin_path: '/notes.txt',
                tool_call_id: 'call-1',
                tool_kind: 'builtin',
            },
        ]);
        expect(rows[2]?.parts).toEqual([]);
        expect(
            database.prepare("SELECT data FROM message_parts WHERE type = 'llm_call'").get()
        ).toEqual({ data: '{"timing":{"durationMs":40}}' });
    });

    it('user retries after a failed read and can recover the conversation', async () => {
        const readModel = createSessionReadModel();
        routeQueriesTo(database, {
            beforeCommit: () => {
                throw new Error('Read interrupted');
            },
        });
        await expect(readModel.getContext(7)).rejects.toThrow('Read interrupted');
        routeQueriesTo(database);
        expect((await readModel.getMessages(7))[0]?.parts[0]?.content).toBe('Original');
    });
});
