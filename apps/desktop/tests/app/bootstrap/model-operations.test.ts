// Install the native filesystem boundary before bootstrap imports its storage adapters.
import '@tests/utils/attachmentFilesystem';

import { mockWindows } from '@tauri-apps/api/mocks';
import { createAgentWindowFixture, network } from '@tests/utils/agentWindow';
import { installAttachmentFilesystem, system } from '@tests/utils/attachmentFilesystem';
import { mockTauriCommand } from '@tests/utils/tauri';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from 'vue';

import {
    createPurposeBinding,
    modelOperationsKey,
    type ModelPurpose,
    modelPurposeSettingsKey,
    useModelOperations,
    useModelPurposeSettings,
} from '@/app/api/models/operations';
import { initializeAgentWindow } from '@/app/bootstrap/agent';

const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aE1sAAAAASUVORK5CYII=';
const bytes = Uint8Array.from(Buffer.from(png, 'base64'));
let fixture: ReturnType<typeof createAgentWindowFixture>;
let settings: ReturnType<typeof initializeAgentWindow>;

beforeEach(async () => {
    fixture = createAgentWindowFixture();
    installAttachmentFilesystem();
    await fixture.window.ready;
    await fixture.window.capabilities.waitForAgent();
    await fixture.window.settings.initialize();
    mockWindows('settings');
    settings = initializeAgentWindow();
    await settings.ready;
    await settings.settings.initialize();
});
afterEach(async () => {
    await settings?.dispose();
    await fixture?.window.dispose();
    vi.unstubAllGlobals();
});
function clients() {
    const app = createApp({});
    app.provide(modelOperationsKey, fixture.window.operations!);
    app.provide(modelPurposeSettingsKey, settings.modelPurposes!);
    return {
        operations: app.runWithContext(useModelOperations),
        purposes: app.runWithContext(useModelPurposeSettings),
    };
}
async function bind(
    purpose: ModelPurpose,
    model: string,
    driver: 'openai-compatible' | 'cohere' | 'typesafe',
    providerId: number
) {
    const apiEndpoint =
        providerId === 1 ? 'https://fixture.invalid/v1' : `https://${driver}.invalid`;
    if (providerId !== 1)
        fixture.database
            .prepare(
                'INSERT INTO providers(id,name,driver,api_endpoint,api_key,logo) VALUES(?,?,?,?,?,?)'
            )
            .run(providerId, driver, driver, apiEndpoint, 'fixture-key', '');
    await clients().purposes.write(
        purpose,
        await createPurposeBinding({ providerId, apiEndpoint, driver }, model)
    );
}
function googleReply(parts: object[]) {
    return new Response(
        'data: ' +
            JSON.stringify({
                candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }],
            }) +
            '\n\n',
        { headers: { 'content-type': 'text/event-stream' } }
    );
}

describe('given the production main window owns remote model operations', () => {
    it('user requests images, embeddings and ranking then sends operation inputs without chat instructions or tools', async () => {
        await bind('image', 'raster', 'openai-compatible', 1);
        await bind('embedding', 'vector', 'openai-compatible', 1);
        await bind('rerank', 'rank', 'cohere', 3);
        mockWindows('main');
        network.replies.push(
            Response.json({ data: [{ b64_json: png }] }),
            Response.json({ data: [{ index: 0, embedding: [0.5, 1] }] }),
            Response.json({ results: [{ index: 0, relevance_score: 0.91 }] })
        );
        const { operations } = clients();

        await operations.image({ prompt: 'A beautiful kitten' });
        await operations.embedding({ values: ['A document to index'] });
        await operations.rerank({ query: 'kitten', documents: [{ id: 'one', text: 'A kitten' }] });

        expect(network.requests).toHaveLength(3);
        expect(network.requests[0]).toMatchObject({
            model: 'raster',
            prompt: 'A beautiful kitten',
        });
        expect(network.requests[1]).toMatchObject({
            model: 'vector',
            input: ['A document to index'],
        });
        expect(network.requests[2]).toMatchObject({
            model: 'rank',
            query: 'kitten',
            documents: ['A kitten'],
        });
        for (const request of network.requests)
            for (const field of ['messages', 'system', 'systemPrompt', 'instructions', 'tools'])
                expect(request).not.toHaveProperty(field);
    });

    it('user explicitly chooses simulated decisions and keeps their binding separate from native decisions across restart', async () => {
        await bind('decision-emulated', 'chat-decision', 'openai-compatible', 1);
        mockWindows('main');
        const request = {
            state: 'ready',
            questions: { ready: { type: 'boolean' as const, instructions: 'Ready?' } },
        };
        await expect(clients().operations.decision(request)).rejects.toMatchObject({
            code: 'INVALID_CONFIG',
        });
        expect(network.requests).toEqual([]);
        network.replies.push(
            Response.json({
                id: 'completion',
                model: 'chat-decision',
                created: 1,
                choices: [
                    {
                        index: 0,
                        message: { role: 'assistant', content: '{"q0":0.75}' },
                        finish_reason: 'stop',
                    },
                ],
                usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
            })
        );
        expect(await clients().operations.decision({ ...request, mode: 'emulated' })).toMatchObject(
            {
                mode: 'emulated',
                answers: { ready: { probability: 0.75 } },
                warnings: expect.arrayContaining([{ code: 'EMULATED_DECISION' }]),
            }
        );
        expect(
            fixture.database.prepare('SELECT kind,model_name,status FROM session_turns').all()
        ).toEqual([
            { kind: 'decision-emulated', model_name: 'chat-decision', status: 'completed' },
        ]);
        const saved = await clients().purposes.read('decision-emulated');
        await settings.dispose();
        mockWindows('settings');
        settings = initializeAgentWindow();
        await settings.ready;
        expect(await clients().purposes.read('decision-emulated')).toBe(saved);
        expect(await clients().purposes.read('decision')).toBe('');
    });

    it('user binds decision, embedding and rerank models and receives their answers and independent usage records', async () => {
        expect(settings.operations).toBeUndefined();
        await bind('decision', 'jev-1.14.0', 'typesafe', 2);
        await bind('embedding', 'vector', 'openai-compatible', 1);
        await bind('rerank', 'rank', 'cohere', 3);
        mockWindows('main');
        network.replies.push(
            Response.json({
                answers: { ready: { type: 'noul', noul: 0.75 } },
                usage: { input_tokens: 0, output_tokens: 1 },
            }),
            Response.json({
                data: [{ index: 0, embedding: [0.5, 1] }],
                usage: { prompt_tokens: 2, total_tokens: 2 },
            }),
            Response.json({ results: [{ index: 1, relevance_score: 0.91 }] })
        );
        const { operations } = clients();
        expect(
            await operations.decision({
                state: 'ready',
                questions: { ready: { type: 'boolean', instructions: 'Ready?' } },
            })
        ).toMatchObject({ answers: { ready: { probability: 0.75 } } });
        expect(await operations.embedding({ values: ['document'] })).toMatchObject({
            vectors: [[0.5, 1]],
        });
        expect(
            await operations.rerank({
                query: 'second',
                topN: 1,
                documents: [
                    { id: 'one', text: 'first' },
                    { id: 'two', text: 'second' },
                ],
            })
        ).toMatchObject({ ranking: [{ id: 'two', score: 0.91 }] });
        expect(
            fixture.database
                .prepare('SELECT kind,model_name,status,tokens_used FROM session_turns ORDER BY id')
                .all()
        ).toEqual([
            { kind: 'decision', model_name: 'jev-1.14.0', status: 'completed', tokens_used: 1 },
            { kind: 'embedding', model_name: 'vector', status: 'completed', tokens_used: 2 },
            { kind: 'rerank', model_name: 'rank', status: 'completed', tokens_used: null },
        ]);
    });

    it('user previews a bounded copy, expands the cached original, and saves exact provider bytes before the file disappears', async () => {
        await bind('image', 'raster', 'openai-compatible', 1);
        mockWindows('main');
        network.replies.push(Response.json({ data: [{ b64_json: png }] }));
        const { operations } = clients();
        const result = await operations.image({ prompt: 'One pixel' });
        const asset = result.images[0]!;
        const bounded = await operations.preview(asset);
        expect(bounded).toMatch(/^asset:\/\/\/cache\/thumbnails\/[0-9a-f]{32}\.png$/);
        const original = await operations.preview(asset, 'original');
        expect(original).toMatch(/^asset:/);
        expect(new Uint8Array(await (await fetch(original)).arrayBuffer())).toEqual(bytes);
        mockTauriCommand('plugin:dialog|save', null);
        expect(await operations.saveOriginal(asset)).toBe(false);
        mockTauriCommand('plugin:dialog|save', '/export/result.png');
        expect(await operations.saveOriginal(asset)).toBe(true);
        expect(system.files.get('/export/result.png')).toEqual(bytes);
        system.files.delete(original.slice('asset://'.length));
        await expect(operations.preview(asset)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    });

    it('user receives text and an image in order and can continue a reloaded Google conversation with its original signature', async () => {
        mockWindows('main');
        fixture.database.exec(
            'UPDATE providers SET driver=\'google\',api_endpoint=\'https://gemini.invalid\' WHERE id=1; UPDATE models SET model_id=\'gemini-2.5-flash\',attachment=1,modalities=\'{"input":["text","image"],"output":["text"]}\' WHERE id=1'
        );
        network.replies.push(
            googleReply([
                { text: 'First paragraph.' },
                {
                    inlineData: { data: png, mimeType: 'image/png' },
                    thoughtSignature: 'fixture-signature',
                },
                { text: 'Last paragraph.' },
            ])
        );
        const started = await fixture.window.api.startTask({ prompt: 'Draw a pixel' });
        await started.completion;
        const snapshot = fixture.window.api.getTaskSnapshot(started.taskId)!;
        const sessionId = snapshot.sessionId!;
        const live = snapshot.sessionHistory.find((m) => m.role === 'assistant')!;
        expect(live.parts.map((part) => part.type)).toEqual(['text', 'image', 'text']);
        const { history } = await fixture.window.api.loadSession(sessionId);
        const restored = history.find((m) => m.role === 'assistant')!;
        expect(restored.parts).toMatchObject([
            { type: 'text', content: 'First paragraph.' },
            { type: 'image', asset: { mediaType: 'image/png', size: bytes.length } },
            { type: 'text', content: 'Last paragraph.' },
        ]);
        expect(JSON.stringify(history)).not.toContain(png);
        network.replies.push(googleReply([{ text: 'Continued.' }]));
        const next = await fixture.window.api.startTask({ sessionId, prompt: 'Continue' });
        await next.completion;
        expect(network.requests.at(-1)?.contents).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    role: 'model',
                    parts: [
                        { text: 'First paragraph.' },
                        {
                            inlineData: { mimeType: 'image/png', data: png },
                            thoughtSignature: 'fixture-signature',
                        },
                        { text: 'Last paragraph.' },
                    ],
                }),
            ])
        );
    });
});
