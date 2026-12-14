import '@tests/utils/attachmentFilesystem';

import { createAgentWindowFixture, network, response } from '@tests/utils/agentWindow';
import { installAttachmentFilesystem, system } from '@tests/utils/attachmentFilesystem';
import { mockTauriCommand } from '@tests/utils/tauri';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createPersistedAttachmentFromData, readOriginalImage } from '@/modules/attachments';
import { persistRefreshedModels } from '@/modules/models/metadata/refresh.io';
import { retryImageSettings } from '@/views/SearchView/composables/useSearchRequest';

const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aE1sAAAAASUVORK5CYII=';
const transparentMask =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=';
const imageModel = 'qianai/gpt-image-2.6-sunburst';
let fixture: ReturnType<typeof createAgentWindowFixture>;
const urls: string[] = [];

beforeEach(async () => {
    fixture = createAgentWindowFixture();
    installAttachmentFilesystem();
    await fixture.window.ready;
    await fixture.window.settings.initialize();
    await persistRefreshedModels({
        providerId: 1,
        models: [{ id: imageModel, name: 'Image', capabilities: { operations: { image: {} } } }],
    });
    urls.length = 0;
    network.respondToGeneration = async (url) => {
        urls.push(url);
        return url.endsWith('/images/generations')
            ? Response.json({ data: [{ b64_json: png }] })
            : response('Earlier chat reply');
    };
});
afterEach(async () => {
    await fixture?.window.dispose();
    vi.unstubAllGlobals();
});

function start(prompt: string, sessionId?: number) {
    return fixture.window.api.startTask({ prompt, providerId: 1, modelId: imageModel, sessionId });
}

/** A generated result reaches the composer as a persisted image attachment. */
async function referenceAttachment(asset: Parameters<typeof readOriginalImage>[0], name: string) {
    const data = await readOriginalImage(asset, new AbortController().signal);
    return createPersistedAttachmentFromData({
        type: 'image',
        name,
        originPath: `generated:${asset.key}`,
        mimeType: 'image/png',
        size: data.byteLength,
        data,
    });
}

describe('given an image model selected in the ordinary conversation', () => {
    it('user edits a published image then the chosen original and mask reach the edit endpoint with only the new instruction', async () => {
        fixture.database.exec("UPDATE providers SET is_builtin = 1, name = 'Magpie' WHERE id = 1");
        const first = await start('A paper kite');
        await first.completion;
        const snapshot = fixture.window.api.getTaskSnapshot(first.taskId)!;
        const published = snapshot.sessionHistory
            .flatMap((message) => message.parts)
            .find((part) => part.type === 'image')!.asset;
        const reference = await referenceAttachment(published, 'reference.png');
        let submitted: FormData | undefined;
        network.respondToGeneration = async (url, init) => {
            expect(url).toBe('https://fixture.invalid/v1/images/edits');
            submitted = init.body as FormData;
            return Response.json({ data: [{ b64_json: png }] });
        };
        await fixture.window.privacy.updatePrivacyFilterSettings({
            ...fixture.window.privacy.getPrivacyFilterSettings(),
            operationMode: 'allow',
        });
        const edit = await fixture.window.api.startTask({
            prompt: 'Change the tail',
            providerId: 1,
            modelId: imageModel,
            sessionId: snapshot.sessionId!,
            attachments: [reference],
            image: {
                region: {
                    attachmentId: reference.id,
                    mask: new Uint8Array(Buffer.from(transparentMask, 'base64')),
                },
            },
        });
        await edit.completion;
        expect(submitted!.get('prompt')).toBe('Change the tail');
        for (const [name, encoded] of [
            ['image', png],
            ['mask', transparentMask],
        ] as const) {
            const file = submitted!.get(name) as File;
            expect(file.type).toBe('image/png');
            expect(Buffer.from(await file.arrayBuffer()).toString('base64')).toBe(encoded);
        }
        for (const name of ['messages', 'instructions', 'tools', 'system'])
            expect(submitted!.has(name)).toBe(false);
        const reopened = await fixture.window.api.loadSession(snapshot.sessionId!);
        const editPrompt = reopened.history.find(
            (message) =>
                message.role === 'user' && message.operation === 'image' && message.image?.region
        );
        expect(editPrompt?.image?.region).toMatchObject({ width: 1, height: 1 });
        expect(await retryImageSettings(editPrompt!)).toEqual({
            ok: false,
            messageKey: 'imageEdit.regionUnavailable',
        });
    });

    it('user declines sending an edit then neither the original nor the mask leaves the device', async () => {
        fixture.database.exec("UPDATE providers SET is_builtin = 1, name = 'Magpie' WHERE id = 1");
        const first = await start('A paper kite');
        await first.completion;
        const snapshot = fixture.window.api.getTaskSnapshot(first.taskId)!;
        const published = snapshot.sessionHistory
            .flatMap((message) => message.parts)
            .find((part) => part.type === 'image')!.asset;
        const reference = await referenceAttachment(published, 'reference.png');
        const privacy = fixture.window.privacy;
        const decline = vi.fn(async () => false);
        const release = privacy.registerOperationApproval(decline);
        try {
            await privacy.updatePrivacyFilterSettings({
                ...privacy.getPrivacyFilterSettings(),
                operationMode: 'ask',
            });
            const edit = await fixture.window.api.startTask({
                prompt: 'Remove the tail',
                providerId: 1,
                modelId: imageModel,
                sessionId: snapshot.sessionId!,
                attachments: [reference],
                image: {
                    region: {
                        attachmentId: reference.id,
                        mask: new Uint8Array(Buffer.from(transparentMask, 'base64')),
                    },
                },
            });
            await expect(edit.completion).rejects.toMatchObject({ code: 'PRIVACY_FILTER_BLOCKED' });
            expect(decline).toHaveBeenCalledWith(
                expect.objectContaining({ purpose: 'image', inspection: 'uninspectable' }),
                expect.anything()
            );
            expect(urls).toEqual(['https://fixture.invalid/v1/images/generations']);
            expect(
                (await fixture.window.api.loadSession(snapshot.sessionId!)).history
                    .flatMap((message) => message.parts)
                    .filter((part) => part.type === 'image')
            ).toHaveLength(1);
        } finally {
            release();
        }
    });

    it('user requests two landscape images then both originals appear with the submitted size and quality', async () => {
        fixture.database.exec("UPDATE providers SET is_builtin = 1, name = 'Magpie' WHERE id = 1");
        network.respondToGeneration = (_url, init) => {
            const count = JSON.parse(String(init.body)).n ?? 1;
            return Promise.resolve(
                Response.json({ data: Array.from({ length: count }, () => ({ b64_json: png })) })
            );
        };
        const task = await fixture.window.api.startTask({
            prompt: 'A paper kite',
            modelId: imageModel,
            providerId: 1,
            image: { count: 2, size: '1536x1024', quality: 'high' },
        });
        await task.completion;
        expect(network.requests.reduce((total, request) => total + Number(request.n ?? 1), 0)).toBe(
            2
        );
        for (const request of network.requests)
            expect(request).toMatchObject({ size: '1536x1024', quality: 'high' });
        const snapshot = fixture.window.api.getTaskSnapshot(task.taskId)!;
        expect(
            snapshot.sessionHistory
                .flatMap((message) => message.parts)
                .filter((part) => part.type === 'image')
        ).toHaveLength(2);
    });

    it('user fails an image request then the live and reopened user messages keep the settings and raw prompt for retry', async () => {
        fixture.database.exec("UPDATE providers SET is_builtin = 1, name = 'Magpie' WHERE id = 1");
        network.respondToGeneration = async () =>
            new Response(JSON.stringify({ error: { message: 'fixture image failure' } }), {
                status: 401,
                headers: { 'content-type': 'application/json' },
            });
        const task = await fixture.window.api.startTask({
            prompt: 'A paper kite',
            providerId: 1,
            modelId: imageModel,
            image: { count: 2, size: '1536x1024', quality: 'high' },
        });
        await expect(task.completion).rejects.toThrow();
        const snapshot = fixture.window.api.getTaskSnapshot(task.taskId)!;
        const expected = {
            content: 'A paper kite\n\n比例3:2，质量高，数量2张。',
            operation: 'image',
            image: { count: 2, size: '1536x1024', quality: 'high' },
            inputSnapshot: { text: 'A paper kite' },
        };
        const user = snapshot.sessionHistory.find((message) => message.role === 'user');
        expect(user).toMatchObject(expected);
        expect(await retryImageSettings(user!)).toMatchObject({
            ok: true,
            image: { count: 2, size: '1536x1024', quality: 'high' },
        });
        const sessionId = snapshot.sessionId!;
        const reopened = (await fixture.window.api.loadSession(sessionId)).history.find(
            (message) => message.role === 'user'
        );
        expect(reopened).toMatchObject(expected);
    });

    it('user selects the reported image model after chat then sends only the new image prompt and reopens the saved original', async () => {
        const chat = await fixture.window.api.startTask({
            prompt: 'Old chat history must stay local',
        });
        await chat.completion;
        const sessionId = fixture.window.api.getTaskSnapshot(chat.taskId)!.sessionId!;
        const first = await start('A beautiful kitten', sessionId);
        await first.completion;
        const next = await start('A red kite', sessionId);
        await next.completion;
        expect(urls.slice(1)).toEqual(
            Array(2).fill('https://fixture.invalid/v1/images/generations')
        );
        expect(network.requests.slice(1).map(({ prompt }) => prompt)).toEqual([
            'A beautiful kitten',
            'A red kite',
        ]);
        for (const request of network.requests.slice(1)) {
            expect(request.model).toBe(imageModel);
            for (const field of [
                'messages',
                'input',
                'system',
                'systemPrompt',
                'instructions',
                'tools',
            ])
                expect(request).not.toHaveProperty(field);
            expect(JSON.stringify(request)).not.toContain('Old chat history');
        }
        const history = await fixture.window.api.loadSession(sessionId);
        expect(
            history.history
                .flatMap((message) => message.parts)
                .filter((part) => part.type === 'image')
        ).toHaveLength(2);
        expect([...system.files.values()]).toContainEqual(
            new Uint8Array(Buffer.from(png, 'base64'))
        );
    });

    it('user cancels a pending image then receives no late image and retains a cancelled canvas', async () => {
        const pending = Promise.withResolvers<Response>();
        network.respondToGeneration = () => pending.promise;
        const task = await start('Cancel this image');
        const completion = task.completion.catch((error) => error);
        await expect.poll(() => network.requests.length).toBe(1);
        expect(fixture.window.api.cancelTask(task.taskId)).toBe(true);
        pending.resolve(Response.json({ data: [{ b64_json: png }] }));
        expect(await completion).toMatchObject({ code: 'REQUEST_CANCELLED' });
        const snapshot = fixture.window.api.getTaskSnapshot(task.taskId)!;
        expect(snapshot.status).toBe('cancelled');
        expect(snapshot.sessionHistory.at(-1)).toMatchObject({
            imageGeneration: 'generating',
            runStatus: 'cancelled',
        });
        expect(
            snapshot.sessionHistory
                .flatMap((message) => message.parts)
                .filter((part) => part.type === 'image')
        ).toEqual([]);
    });

    it.each(['disabled', 'redirected'])(
        'user has the selected connection %s during generation then no stale image is published',
        async (change) => {
            const pending = Promise.withResolvers<Response>();
            network.respondToGeneration = () => pending.promise;
            const task = await start('A paper crane');
            const completion = task.completion.catch((error) => error);
            await expect.poll(() => network.requests.length).toBe(1);
            fixture.database.exec(
                change === 'disabled'
                    ? 'UPDATE providers SET enabled = 0 WHERE id = 1'
                    : "UPDATE providers SET api_endpoint = 'https://replacement.invalid/v1' WHERE id = 1"
            );
            pending.resolve(Response.json({ data: [{ b64_json: png }] }));
            expect(await completion).toMatchObject({ code: 'INVALID_CONFIG' });
            expect(fixture.window.api.getTaskSnapshot(task.taskId)?.status).toBe('failed');
        }
    );

    it('user revokes original-input permission during generation then the request aborts and no image is published', async () => {
        const pending = Promise.withResolvers<Response>();
        network.respondToGeneration = () => pending.promise;
        const task = await start('A paper crane');
        const completion = task.completion.catch((error) => error);
        await expect.poll(() => network.requests.length).toBe(1);
        await fixture.window.privacy.updatePrivacyFilterSettings({
            ...fixture.window.privacy.getPrivacyFilterSettings(),
            operationMode: 'deny',
        });
        expect(await completion).toMatchObject({ code: 'PRIVACY_FILTER_BLOCKED' });
        pending.resolve(Response.json({ data: [{ b64_json: png }] }));
        expect(fixture.window.api.getTaskSnapshot(task.taskId)?.status).toBe('failed');
    });

    it('user denies a sensitive prompt then sends no original but can generate a clean prompt afterwards', async () => {
        await fixture.window.privacy.updatePrivacyFilterSettings({
            ...fixture.window.privacy.getPrivacyFilterSettings(),
            operationMode: 'deny',
            useLocalModel: false,
            maskedWords: ['privateword'],
        });
        const task = await start('Draw privateword');
        await expect(task.completion).rejects.toMatchObject({ code: 'PRIVACY_FILTER_BLOCKED' });
        expect(network.requests).toEqual([]);
        const next = await start('A clean prompt');
        await next.completion;
        expect(network.requests[0]?.prompt).toBe('A clean prompt');
    });

    it('user approves an original prompt once then sees queued become generating only after approval', async () => {
        const approval = Promise.withResolvers<boolean>();
        const pending = Promise.withResolvers<Response>();
        const release = fixture.window.privacy.registerOperationApproval(() => approval.promise);
        network.respondToGeneration = () => pending.promise;
        try {
            await fixture.window.privacy.updatePrivacyFilterSettings({
                ...fixture.window.privacy.getPrivacyFilterSettings(),
                operationMode: 'ask',
                useLocalModel: false,
                maskedWords: ['privateword'],
            });
            const task = await start('Draw privateword');
            await expect
                .poll(
                    () =>
                        fixture.window.api.getTaskSnapshot(task.taskId)?.sessionHistory.at(-1)
                            ?.imageGeneration
                )
                .toBe('queued');
            expect(network.requests).toEqual([]);
            approval.resolve(true);
            await expect.poll(() => network.requests.length).toBe(1);
            expect(
                fixture.window.api.getTaskSnapshot(task.taskId)?.sessionHistory.at(-1)
                    ?.imageGeneration
            ).toBe('generating');
            pending.resolve(Response.json({ data: [{ b64_json: png }] }));
            await task.completion;
            expect(network.requests[0]?.prompt).toBe('Draw privateword');
        } finally {
            approval.resolve(false);
            pending.resolve(Response.json({}));
            release();
        }
    });

    it('user receives an image endpoint error then sees a failed canvas without a chat fallback and can retry with a new prompt', async () => {
        network.respondToGeneration = async (url) => {
            urls.push(url);
            return Response.json({ error: { message: 'fixture unauthorized' } }, { status: 401 });
        };
        const task = await start('First try');
        await expect(task.completion).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
        expect(urls).toEqual(['https://fixture.invalid/v1/images/generations']);
        expect(
            fixture.window.api.getTaskSnapshot(task.taskId)?.sessionHistory.at(-1)
        ).toMatchObject({ imageGeneration: 'generating', runStatus: 'failed' });
        network.respondToGeneration = async () => Response.json({ data: [{ b64_json: png }] });
        await (
            await start('Next try')
        ).completion;
    });

    it('user loses original storage then sees failure instead of a successful unsaved image', async () => {
        mockTauriCommand('storage_publish_attachment_bytes', () => {
            throw new Error('fixture storage full');
        });
        const task = await start('A paper crane');
        await expect(task.completion).rejects.toMatchObject({ code: 'MEDIA_PUBLICATION_FAILED' });
        expect(fixture.window.api.getTaskSnapshot(task.taskId)?.status).toBe('failed');
    });
});
