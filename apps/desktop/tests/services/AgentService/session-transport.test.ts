import type { MessageRow } from '@database/queries/messages';
import {
    closeTestDatabases,
    openMigratedDatabase,
    routeQueriesTo,
} from '@tests/database/sqliteHarness';
import {
    digest,
    installAttachmentFilesystem,
    system,
    targetPath,
} from '@tests/utils/attachmentFilesystem';
import { createMessagePart, createMessageRow } from '@tests/utils/messages';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
    findUnsupportedSessionAttachmentTypes,
    loadSessionTransportMessages,
} from '@/app/workflows/agent/historyTransport';

let database: ReturnType<typeof openMigratedDatabase>;

function storeRows(rows: MessageRow[]): void {
    for (const row of rows) {
        database
            .prepare('INSERT INTO messages(id, session_id, role) VALUES (?, 1, ?)')
            .run(row.id, row.role);
        for (const part of row.parts) {
            database
                .prepare(
                    'INSERT INTO message_parts(message_id, type, content, data, sort_order) VALUES (?, ?, ?, ?, ?)'
                )
                .run(row.id, part.type, part.content, part.data, part.sort_order);
        }
    }
}

function callPart(id: number, kind: 'builtin' | 'mcp', callId: string, result?: string) {
    return createMessagePart({
        id,
        message_id: 11,
        type: 'tool_call',
        sort_order: id,
        data: JSON.stringify({
            toolCallId: callId,
            toolKind: kind,
            ...(kind === 'builtin' ? { tool_id: 'bash' } : { tool_name: 'lookup', server_id: 9 }),
            input: '{}',
            status: 'success',
            duration_ms: 12,
            ...(result === undefined ? {} : { output: result }),
        }),
    });
}

describe('a saved conversation is replayed to the model', () => {
    beforeEach(() => {
        database = openMigratedDatabase();
        routeQueriesTo(database);
        database.exec(
            "INSERT INTO sessions(id, session_id, title, model) VALUES (1, 'transport', 'Transport', 'test')"
        );
    });

    afterEach(closeTestDatabases);

    it('user sees multiple tool calls from one message with each result after its call', async () => {
        storeRows([
            createMessageRow({ id: 10, content: 'run both' }),
            createMessageRow({
                id: 11,
                role: 'tool_call',
                parts: [
                    callPart(1, 'builtin', 'call_builtin', 'builtin result'),
                    callPart(2, 'mcp', 'call_mcp', 'mcp result'),
                ],
            }),
        ]);
        const messages = await loadSessionTransportMessages({ sessionId: 1 });
        expect(messages[1]).toMatchObject({
            role: 'assistant',
            content: [],
            tool_calls: [
                { id: 'call_builtin', name: 'builtin__bash', arguments: '{}' },
                { id: 'call_mcp', name: 'mcp__9__lookup', arguments: '{}' },
            ],
        });
        expect(messages.slice(2)).toMatchObject([
            {
                role: 'tool',
                tool_call_id: 'call_builtin',
                name: 'builtin__bash',
                content: 'builtin result',
            },
            {
                role: 'tool',
                tool_call_id: 'call_mcp',
                name: 'mcp__9__lookup',
                content: 'mcp result',
            },
        ]);
    });

    it('user sees a placeholder result for an interrupted call with no saved result', async () => {
        storeRows([
            createMessageRow({ id: 10, content: 'run a tool' }),
            createMessageRow({
                id: 11,
                role: 'tool_call',
                parts: [callPart(1, 'builtin', 'call_1')],
            }),
            createMessageRow({ id: 12, role: 'assistant', content: 'request was interrupted' }),
        ]);
        expect(await loadSessionTransportMessages({ sessionId: 1 })).toMatchObject([
            { role: 'user', content: 'run a tool' },
            {
                role: 'assistant',
                content: [],
                tool_calls: [{ id: 'call_1', name: 'builtin__bash', arguments: '{}' }],
            },
            {
                role: 'tool',
                tool_call_id: 'call_1',
                name: 'builtin__bash',
                content: 'Missing historical tool result.',
            },
            { role: 'assistant', content: [{ type: 'text', text: 'request was interrupted' }] },
        ]);
    });

    it('user switches to a model without image input after a tool screenshot then the history still loads', async () => {
        const hash = 'b'.repeat(64);
        const name = 'image-12345678-1234-4123-8123-123456789abc.png';
        database.exec(`INSERT INTO attachments(id, hash, type, original_name, origin_path, mime_type, size)
            VALUES (1, '${hash}', 'image', '${name}', '${name}', 'image/png', 10)`);
        storeRows([
            createMessageRow({ id: 10, content: 'take a screenshot' }),
            createMessageRow({
                id: 11,
                role: 'tool_call',
                parts: [
                    callPart(1, 'builtin', 'call_1', 'screenshot captured'),
                    createMessagePart({
                        id: 2,
                        message_id: 11,
                        type: 'attachment',
                        data: JSON.stringify({
                            attachmentId: 1,
                            toolCallId: 'call_1',
                            toolKind: 'builtin',
                        }),
                        sort_order: 2,
                    }),
                ],
            }),
        ]);

        expect(
            await findUnsupportedSessionAttachmentTypes({
                sessionId: 1,
                capabilities: { supportsImages: false, supportsFiles: false },
            })
        ).toEqual([]);
        expect(
            await loadSessionTransportMessages({
                sessionId: 1,
                attachmentCapabilities: { supportsImages: false, supportsFiles: false },
            })
        ).toMatchObject([
            { role: 'user', content: 'take a screenshot' },
            {
                role: 'assistant',
                content: [],
                tool_calls: [{ id: 'call_1', name: 'builtin__bash', arguments: '{}' }],
            },
            { role: 'tool', tool_call_id: 'call_1', content: 'screenshot captured' },
        ]);
    });

    it('user switches to a model without file input after a tool read a PDF then the history reports the unsupported file', async () => {
        const hash = 'c'.repeat(64);
        database.exec(`INSERT INTO attachments(id, hash, type, original_name, origin_path, mime_type, size)
            VALUES (1, '${hash}', 'file', 'report.pdf', '/report.pdf', 'application/pdf', 10)`);
        storeRows([
            createMessageRow({ id: 10, content: 'read the report' }),
            createMessageRow({
                id: 11,
                role: 'tool_call',
                parts: [
                    callPart(1, 'builtin', 'call_1', 'report.pdf attached'),
                    createMessagePart({
                        id: 2,
                        message_id: 11,
                        type: 'attachment',
                        data: JSON.stringify({
                            attachmentId: 1,
                            toolCallId: 'call_1',
                            toolKind: 'builtin',
                        }),
                        sort_order: 2,
                    }),
                ],
            }),
        ]);

        expect(
            await findUnsupportedSessionAttachmentTypes({
                sessionId: 1,
                capabilities: { supportsImages: true, supportsFiles: false },
            })
        ).toEqual(['file']);
        expect(
            await findUnsupportedSessionAttachmentTypes({
                sessionId: 1,
                capabilities: { supportsImages: true, supportsFiles: true },
            })
        ).toEqual([]);
        expect(
            await loadSessionTransportMessages({
                sessionId: 1,
                attachmentCapabilities: { supportsImages: true, supportsFiles: false },
            })
        ).toMatchObject([
            { role: 'user', content: 'read the report' },
            {
                role: 'assistant',
                content: [],
                tool_calls: [{ id: 'call_1', name: 'builtin__bash', arguments: '{}' }],
            },
            { role: 'tool', tool_call_id: 'call_1', content: 'report.pdf attached' },
        ]);
    });

    it('user sees reasoning and text kept on a tool-call message beside its call parts', async () => {
        storeRows([
            createMessageRow({
                id: 11,
                role: 'tool_call',
                parts: [
                    createMessagePart({
                        id: 1,
                        message_id: 11,
                        type: 'reasoning',
                        content: 'need a command',
                        sort_order: 0,
                    }),
                    createMessagePart({
                        id: 2,
                        message_id: 11,
                        type: 'text',
                        content: 'Running it',
                        sort_order: 1,
                    }),
                    callPart(3, 'builtin', 'call_1', 'builtin result'),
                ],
            }),
        ]);

        expect(await loadSessionTransportMessages({ sessionId: 1 })).toMatchObject([
            {
                role: 'assistant',
                content: [
                    { type: 'reasoning', text: 'need a command' },
                    { type: 'text', text: 'Running it' },
                ],
                tool_calls: [{ id: 'call_1', name: 'builtin__bash', arguments: '{}' }],
            },
            {
                role: 'tool',
                tool_call_id: 'call_1',
                name: 'builtin__bash',
                content: 'builtin result',
            },
        ]);
    });

    it('user sees text and reasoning replayed in their original order', async () => {
        storeRows([
            createMessageRow({
                role: 'assistant',
                parts: [
                    createMessagePart({ id: 1, type: 'reasoning', content: 'plan', sort_order: 0 }),
                    createMessagePart({ id: 2, type: 'text', content: 'answer', sort_order: 1 }),
                    createMessagePart({
                        id: 3,
                        type: 'reasoning',
                        content: 'review',
                        sort_order: 2,
                    }),
                    createMessagePart({ id: 4, type: 'text', content: 'done', sort_order: 3 }),
                ],
            }),
        ]);
        expect(await loadSessionTransportMessages({ sessionId: 1 })).toMatchObject([
            {
                role: 'assistant',
                content: [
                    { type: 'reasoning', text: 'plan' },
                    { type: 'text', text: 'answer' },
                    { type: 'reasoning', text: 'review' },
                    { type: 'text', text: 'done' },
                ],
            },
        ]);
    });

    it('user sees reasoning provider options restored from the saved part', async () => {
        storeRows([
            createMessageRow({
                role: 'assistant',
                parts: [
                    createMessagePart({
                        id: 1,
                        type: 'reasoning',
                        content: 'plan',
                        sort_order: 0,
                        data: JSON.stringify({
                            openai: { itemId: 'rs_1', reasoningEncryptedContent: 'enc' },
                        }),
                    }),
                    createMessagePart({ id: 2, type: 'text', content: 'answer', sort_order: 1 }),
                ],
            }),
        ]);
        expect(await loadSessionTransportMessages({ sessionId: 1 })).toMatchObject([
            {
                role: 'assistant',
                content: [
                    {
                        type: 'reasoning',
                        text: 'plan',
                        providerOptions: {
                            openai: { itemId: 'rs_1', reasoningEncryptedContent: 'enc' },
                        },
                    },
                    { type: 'text', text: 'answer' },
                ],
            },
        ]);
    });

    it('user sees malformed reasoning part data ignored', async () => {
        // Simulate a damaged record that bypassed the write constraint.
        database.exec('PRAGMA ignore_check_constraints = ON');
        storeRows([
            createMessageRow({
                role: 'assistant',
                parts: [
                    createMessagePart({
                        id: 1,
                        type: 'reasoning',
                        content: 'plan',
                        sort_order: 0,
                        data: '[]',
                    }),
                ],
            }),
        ]);
        expect(await loadSessionTransportMessages({ sessionId: 1 })).toMatchObject([
            { role: 'assistant', content: [{ type: 'reasoning', text: 'plan' }] },
        ]);
    });

    it('user does not see blank text and reasoning parts sent to the model', async () => {
        storeRows([
            createMessageRow({
                role: 'assistant',
                parts: [
                    createMessagePart({ id: 1, type: 'text', content: '', sort_order: 0 }),
                    createMessagePart({ id: 2, type: 'reasoning', content: '   ', sort_order: 1 }),
                    createMessagePart({ id: 3, type: 'text', content: 'Answer', sort_order: 2 }),
                    createMessagePart({
                        id: 4,
                        type: 'reasoning',
                        content: 'Thought',
                        sort_order: 3,
                    }),
                ],
            }),
        ]);

        expect(await loadSessionTransportMessages({ sessionId: 1 })).toMatchObject([
            {
                role: 'assistant',
                content: [
                    { type: 'text', text: 'Answer' },
                    { type: 'reasoning', text: 'Thought' },
                ],
            },
        ]);
    });

    it('user does not see assistant rows with no renderable content sent', async () => {
        database.exec(`INSERT INTO attachments(id, hash, type, original_name, origin_path, mime_type, size)
            VALUES (1, 'hash', 'image', 'image.png', '/image.png', 'image/png', 1)`);
        storeRows([
            createMessageRow({ id: 10, content: 'Question' }),
            createMessageRow({
                id: 11,
                role: 'assistant',
                parts: [
                    createMessagePart({
                        id: 1,
                        message_id: 11,
                        type: 'attachment',
                        data: '{"attachmentId":1}',
                        sort_order: 0,
                    }),
                ],
            }),
            createMessageRow({ id: 12, role: 'assistant', content: 'Answer' }),
        ]);

        expect(await loadSessionTransportMessages({ sessionId: 1 })).toMatchObject([
            { role: 'user', content: 'Question' },
            { role: 'assistant', content: [{ type: 'text', text: 'Answer' }] },
        ]);
    });

    it('user continues after a generated image and it is replayed with image-capable models', async () => {
        const hash = 'b'.repeat(64);
        const name = 'image-12345678-1234-4123-8123-123456789abc.png';
        database.exec(`INSERT INTO attachments(id, hash, type, original_name, origin_path, mime_type, size)
            VALUES (1, '${hash}', 'image', '${name}', '${name}', 'image/png', 10)`);
        storeRows([
            createMessageRow({ id: 10, content: 'draw a cat' }),
            createMessageRow({
                id: 11,
                role: 'assistant',
                parts: [
                    createMessagePart({
                        id: 1,
                        message_id: 11,
                        type: 'attachment',
                        data: JSON.stringify({ attachmentId: 1, originPath: name }),
                        sort_order: 0,
                    }),
                ],
            }),
            createMessageRow({ id: 12, content: 'what is on it' }),
        ]);

        expect(await loadSessionTransportMessages({ sessionId: 1 })).toMatchObject([
            { role: 'user', content: 'draw a cat' },
            {
                role: 'assistant',
                content: [
                    {
                        type: 'asset',
                        asset: {
                            key: `1:${hash}`,
                            name,
                            mediaType: 'image/png',
                            size: 10,
                        },
                    },
                ],
            },
            { role: 'user', content: 'what is on it' },
        ]);
        expect(
            await loadSessionTransportMessages({
                sessionId: 1,
                attachmentCapabilities: { supportsImages: false, supportsFiles: true },
            })
        ).toMatchObject([
            { role: 'user', content: 'draw a cat' },
            { role: 'user', content: 'what is on it' },
        ]);
        expect(
            await findUnsupportedSessionAttachmentTypes({
                sessionId: 1,
                capabilities: { supportsImages: false, supportsFiles: false },
            })
        ).toEqual([]);
    });

    it('user continues with an earlier pasted image when the selected model reads images', async () => {
        installAttachmentFilesystem();
        const bytes = Uint8Array.from([1, 2, 3, 4]);
        const hash = digest(bytes);
        system.files.set(targetPath('image', hash), bytes);
        database
            .prepare(
                `INSERT INTO attachments(id, hash, type, original_name, origin_path, mime_type, size)
                 VALUES (1, ?, 'image', 'pasted.png', '/pasted.png', 'image/png', ?)`
            )
            .run(hash, bytes.byteLength);
        storeRows([
            createMessageRow({
                id: 10,
                content: 'what is this',
                parts: [
                    createMessagePart({
                        id: 1,
                        message_id: 10,
                        type: 'text',
                        content: 'what is this',
                        sort_order: 0,
                    }),
                    createMessagePart({
                        id: 2,
                        message_id: 10,
                        type: 'attachment',
                        data: '{"attachmentId":1}',
                        sort_order: 1,
                    }),
                ],
            }),
            createMessageRow({ id: 11, role: 'assistant', content: 'a cat' }),
            createMessageRow({ id: 12, content: 'make it blue' }),
        ]);

        const messages = await loadSessionTransportMessages({ sessionId: 1 });
        expect(messages[0]).toMatchObject({ role: 'user' });
        expect(messages.slice(1)).toMatchObject([
            { role: 'assistant', content: [{ type: 'text', text: 'a cat' }] },
            { role: 'user', content: 'make it blue' },
        ]);
        expect(messages[0]?.content).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    type: 'image',
                    mimeType: 'image/png',
                    data: Buffer.from(bytes).toString('base64'),
                }),
            ])
        );
        expect(
            await loadSessionTransportMessages({
                sessionId: 1,
                attachmentCapabilities: { supportsImages: false, supportsFiles: true },
            })
        ).toMatchObject([
            { role: 'user', content: 'what is this' },
            { role: 'assistant', content: [{ type: 'text', text: 'a cat' }] },
            { role: 'user', content: 'make it blue' },
        ]);
        expect(
            await findUnsupportedSessionAttachmentTypes({
                sessionId: 1,
                capabilities: { supportsImages: false, supportsFiles: false },
            })
        ).toEqual([]);
    });

    it('user sees no history queried when there is no session', async () => {
        expect(await loadSessionTransportMessages({})).toEqual([]);
    });
});

describe('ordered assistant originals in a reopened database', () => {
    afterEach(closeTestDatabases);
    it('user reopens a mixed reply and the original reference stays between the two text parts', async () => {
        database = openMigratedDatabase();
        routeQueriesTo(database);
        const hash = 'a'.repeat(64);
        const name = 'image-12345678-1234-4123-8123-123456789abc.png';
        database.exec(
            "INSERT INTO sessions(id,session_id,title,model) VALUES(1,'mixed','Mixed','fixture')"
        );
        database
            .prepare(
                "INSERT INTO attachments(id,hash,type,original_name,origin_path,mime_type,size) VALUES(4,?,'image',?,?,'image/png',10)"
            )
            .run(hash, name, name);
        storeRows([
            createMessageRow({
                id: 10,
                role: 'assistant',
                parts: [
                    createMessagePart({
                        id: 1,
                        message_id: 10,
                        type: 'text',
                        content: 'left',
                        sort_order: 0,
                    }),
                    createMessagePart({
                        id: 2,
                        message_id: 10,
                        type: 'attachment',
                        data: JSON.stringify({ attachmentId: 4, originPath: name }),
                        sort_order: 1,
                    }),
                    createMessagePart({
                        id: 3,
                        message_id: 10,
                        type: 'text',
                        content: 'right',
                        sort_order: 2,
                    }),
                ],
            }),
        ]);
        expect((await loadSessionTransportMessages({ sessionId: 1 }))[0]?.content).toEqual([
            { type: 'text', text: 'left' },
            { type: 'asset', asset: { key: `4:${hash}`, name, mediaType: 'image/png', size: 10 } },
            { type: 'text', text: 'right' },
        ]);
    });
});
