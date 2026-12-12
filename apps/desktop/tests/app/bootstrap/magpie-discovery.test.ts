import '@tests/utils/attachmentFilesystem';

import { mockWindows } from '@tauri-apps/api/mocks';
import { createAgentWindowFixture, network, response } from '@tests/utils/agentWindow';
import { installAttachmentFilesystem } from '@tests/utils/attachmentFilesystem';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { initializeAgentWindow } from '@/app/bootstrap/agent';
import { getActiveModel, listModelOptions } from '@/modules/models/public';

const windows: ReturnType<typeof initializeAgentWindow>[] = [];
let context: Awaited<ReturnType<typeof fixture>>;
const models = [
    { id: 'chat' },
    { id: 'canvas', kind: 'image' },
    { id: 'vectors', kind: 'embedding' },
    { id: 'rank', kind: 'rerank' },
];

function responsesReply(content: string): Response {
    const item = { type: 'message', id: 'magpie-message', role: 'assistant', content: [] };
    const events = [
        {
            type: 'response.created',
            response: { id: 'magpie-response', created_at: 1, model: 'fixture-model' },
        },
        { type: 'response.output_item.added', output_index: 0, item },
        {
            type: 'response.output_text.delta',
            item_id: item.id,
            output_index: 0,
            content_index: 0,
            delta: content,
        },
        {
            type: 'response.output_item.done',
            output_index: 0,
            item: { ...item, content: [{ type: 'output_text', text: content, annotations: [] }] },
        },
        {
            type: 'response.completed',
            response: {
                id: 'magpie-response',
                status: 'completed',
                usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
            },
        },
    ];
    return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), {
        headers: { 'content-type': 'text/event-stream' },
    });
}

afterEach(async () => {
    for (const window of windows.splice(0).reverse()) await window.dispose();
});

beforeEach(async () => {
    context = await fixture();
});

async function fixture() {
    const main = createAgentWindowFixture();
    installAttachmentFilesystem();
    windows.push(main.window);
    await main.window.ready;
    main.database.exec(`UPDATE providers SET name = 'Magpie', is_builtin = 1,
        api_endpoint = 'https://magpie.fixture.invalid/custom/v1', logo = 'magpie.png'
        WHERE id = 1;`);
    mockWindows('settings');
    const settings = initializeAgentWindow();
    windows.push(settings);
    await settings.ready;
    return { ...main, settings };
}

describe('given the existing built-in Magpie provider', () => {
    it('user selects a discovered image model then sends only the image prompt and receives an image in the conversation', async () => {
        const { settings, window } = context;
        const png =
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aE1sAAAAASUVORK5CYII=';
        network.respondToDiscovery = async () => Response.json({ data: models });
        await settings.modelAdministration!.persistRefreshedModels({
            providerId: 1,
            models: await settings.models.listModels(1),
        });
        const generationUrls: string[] = [];
        network.respondToGeneration = async (url) => {
            generationUrls.push(url);
            return new URL(url).pathname.endsWith('/images/generations')
                ? Response.json({ data: [{ b64_json: png }] })
                : Response.json(
                      { error: { message: 'Image model received a chat request' } },
                      { status: 400 }
                  );
        };

        const task = await window.api.startTask({
            prompt: 'A beautiful kitten',
            providerId: 1,
            modelId: 'canvas',
        });
        await task.completion;

        expect(generationUrls).toEqual([
            'https://magpie.fixture.invalid/custom/v1/images/generations',
        ]);
        expect(network.requests).toHaveLength(1);
        expect(network.requests[0]).toMatchObject({
            model: 'canvas',
            prompt: 'A beautiful kitten',
        });
        for (const field of [
            'messages',
            'system',
            'systemPrompt',
            'instructions',
            'tools',
            'input',
        ])
            expect(network.requests[0]).not.toHaveProperty(field);
        const snapshot = window.api.getTaskSnapshot(task.taskId)!;
        expect(snapshot.status).toBe('completed');
        expect(
            snapshot.sessionHistory
                .flatMap((message) => message.parts)
                .filter((part) => part.type === 'image')
        ).toHaveLength(1);
        const restored = await window.api.loadSession(snapshot.sessionId!);
        expect(
            restored.history
                .flatMap((message) => message.parts)
                .filter((part) => part.type === 'image')
        ).toHaveLength(1);
    });

    it('user refreshes from settings and receives non-chat models through the main-owned connection', async () => {
        const { settings } = context;
        network.respondToDiscovery = async () =>
            Response.json({
                data:
                    new URL(network.discovery.at(-1)!.url).searchParams.get('kind') === 'all'
                        ? models
                        : models.slice(0, 1),
            });

        const discovered = await settings.models.listModels(1);

        expect(discovered.map(({ id }) => id)).toEqual(['chat', 'canvas', 'vectors', 'rank']);
        expect(discovered.map(({ capabilities }) => capabilities?.operations)).toEqual([
            { language: {} },
            { image: {} },
            { embedding: {} },
            { rerank: {} },
        ]);
        expect(network.discovery.map(({ url }) => url)).toEqual([
            'https://magpie.fixture.invalid/custom/v1/models?kind=all',
        ]);
        expect(network.discovery[0]!.headers.get('authorization')).toBe('Bearer fixture-secret');
        expect(network.requests).toEqual([]);
    });

    it('user requests language or image models and receives only matching Magpie kinds without changing the public contract', async () => {
        const { settings } = context;
        network.respondToDiscovery = async () => Response.json({ data: models });

        expect(
            (await settings.models.listModels(1, { operations: ['language', 'image'] })).map(
                ({ id }) => id
            )
        ).toEqual(['chat', 'canvas']);
        expect(
            (await settings.models.listModels(1, { operations: ['embedding', 'rerank'] })).map(
                ({ id }) => id
            )
        ).toEqual(['vectors', 'rank']);
        expect(await settings.models.listModels(1, { operations: [] })).toEqual([]);
        expect(
            network.discovery.every(({ url }) => new URL(url).searchParams.get('kind') === 'all')
        ).toBe(true);
    });

    it('user saves a refreshed Magpie catalog and keeps image models available to chat while embedding and rerank stay out', async () => {
        const { settings } = context;
        network.respondToDiscovery = async () => Response.json({ data: models });
        const discovered = await settings.models.listModels(1);

        await settings.modelAdministration!.persistRefreshedModels({
            providerId: 1,
            models: discovered,
        });

        expect((await listModelOptions()).map(({ model_id }) => model_id).sort()).toEqual([
            'canvas',
            'chat',
            'fixture-model',
        ]);
        const saved = await settings.modelAdministration!.findModelsWithProvider({ providerId: 1 });
        expect(saved.map(({ model_id }) => model_id).sort()).toEqual([
            'canvas',
            'chat',
            'fixture-model',
            'rank',
            'vectors',
        ]);
        expect((await getActiveModel())?.model_id).toBe('fixture-model');
    });

    it.each([
        ['custom same-name provider', "is_builtin = 0, name = 'Magpie'"],
        ['another built-in provider', "is_builtin = 1, name = 'Another provider'"],
        ['another protocol', "driver = 'openai'"],
    ])(
        'user refreshes a %s without receiving Magpie-only request parameters',
        async (_case, change) => {
            const { database, settings } = context;
            database.exec(`UPDATE providers SET ${change}, api_endpoint = 'http://127.0.0.1:3425/v1'
            WHERE id = 1;`);
            network.respondToDiscovery = async () => Response.json({ data: [models[1]] });

            const discovered = await settings.models.listModels(1);

            expect(discovered).toEqual([{ id: 'canvas', name: 'canvas' }]);
            expect(network.discovery.map(({ url }) => url)).toEqual([
                'http://127.0.0.1:3425/v1/models',
            ]);
        }
    );

    it('user sees an error for a malformed Magpie refresh and can refresh again without saving a partial list', async () => {
        const { database, settings } = context;
        network.replies.push(
            Response.json({ data: [models[0], { kind: 'image' }] }),
            Response.json({ data: models })
        );

        await expect(settings.models.listModels(1)).rejects.toMatchObject({ code: 'API_ERROR' });
        expect(database.prepare('SELECT model_id FROM models').all()).toEqual([
            { model_id: 'fixture-model' },
        ]);
        expect((await settings.models.listModels(1)).map(({ id }) => id)).toEqual([
            'chat',
            'canvas',
            'vectors',
            'rank',
        ]);
    });

    it('user cancels a pending Magpie refresh and can refresh again without a late result', async () => {
        const { settings } = context;
        network.respondToDiscovery = async (signal) =>
            new Promise<Response>((_resolve, reject) => {
                signal?.addEventListener(
                    'abort',
                    () => reject(new DOMException('Cancelled', 'AbortError')),
                    { once: true }
                );
            });
        const cancellation = new AbortController();
        const pending = settings.models.listModels(1, { signal: cancellation.signal });
        await expect.poll(() => network.discovery.length).toBe(1);

        cancellation.abort();

        await expect(pending).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
        await expect.poll(() => network.discovery[0]!.signal?.aborted).toBe(true);
        network.respondToDiscovery = async () => Response.json({ data: models });
        expect((await settings.models.listModels(1)).map(({ id }) => id)).toEqual([
            'chat',
            'canvas',
            'vectors',
            'rank',
        ]);
    });

    it('user chats through stateless Responses after refreshing Magpie without discovery parameters or saved profile changes', async () => {
        const { database, settings, window } = context;
        const readProfile = () => database.prepare('SELECT * FROM providers WHERE id = 1').get();
        const profile = readProfile();
        network.respondToDiscovery = async () => Response.json({ data: models });
        const generationUrls: string[] = [];
        network.respondToGeneration = async (url) => {
            generationUrls.push(url);
            return new URL(url).pathname.endsWith('/responses')
                ? responsesReply('Magpie answer')
                : response('Magpie answer');
        };
        await settings.models.listModels(1);

        const task = await window.api.startTask({ prompt: 'hello' });

        expect((await task.completion).response).toBe('Magpie answer');
        expect(generationUrls).toEqual(['https://magpie.fixture.invalid/custom/v1/responses']);
        expect(network.requests[0]).toMatchObject({
            model: 'fixture-model',
            input: expect.arrayContaining([
                expect.objectContaining({
                    role: 'user',
                    content: [{ type: 'input_text', text: 'hello' }],
                }),
            ]),
            stream: true,
            store: false,
        });
        expect(network.requests[0]).not.toHaveProperty('messages');
        expect(readProfile()).toEqual(profile);
    });

    it.each([
        ['a custom provider with the same name', 'is_builtin = 0'],
        ['another built-in provider', "name = 'Another provider'"],
    ])('user chats with %s through the unchanged compatible protocol', async (_case, change) => {
        const { database, window } = context;
        database.exec(`UPDATE providers SET ${change} WHERE id = 1;`);
        const generationUrls: string[] = [];
        network.respondToGeneration = async (url) => {
            generationUrls.push(url);
            return response('Compatible answer');
        };

        const task = await window.api.startTask({ prompt: 'hello' });

        expect((await task.completion).response).toBe('Compatible answer');
        expect(generationUrls).toEqual([
            'https://magpie.fixture.invalid/custom/v1/chat/completions',
        ]);
        expect(network.requests[0]).toHaveProperty('messages');
        expect(network.requests[0]).not.toHaveProperty('input');
    });
});
