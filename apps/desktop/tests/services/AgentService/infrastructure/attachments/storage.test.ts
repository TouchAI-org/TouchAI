import {
    digest,
    installAttachmentFilesystem,
    system,
    targetPath,
} from '@tests/utils/attachmentFilesystem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    previewOriginalImage,
    publishOriginalImage,
    readOriginalImage,
} from '@/modules/attachments/originals.io';
import {
    createAttachment,
    createPersistedAttachmentFromData,
    hydratePersistedAttachmentByHash,
    hydratePersistedAttachments,
    persistPreparedAttachment,
    prepareAttachmentForPersistence,
} from '@/modules/attachments/storage.io';

import {
    closeTestDatabases,
    openMigratedDatabase,
    routeQueriesTo,
} from '../../../../database/sqliteHarness';

let database: ReturnType<typeof openMigratedDatabase>;
const sample = new Uint8Array([1, 2, 3, 4]);

beforeEach(() => {
    database = openMigratedDatabase();
    routeQueriesTo(database);
    installAttachmentFilesystem();
});

afterEach(() => {
    closeTestDatabases();
    vi.unstubAllGlobals();
});

async function draft(type: 'image' | 'file' = 'file', path = '/original/report.pdf') {
    system.files.set(path, sample.slice());
    return createAttachment(type, path);
}

function records() {
    return database.prepare('SELECT * FROM attachments ORDER BY id').all();
}

describe('given a file is attached before submission', () => {
    it('user sees source metadata and no persistent copy before sending', async () => {
        const index = await draft();
        expect(index).toMatchObject({
            name: 'report.pdf',
            size: 4,
            originPath: '/original/report.pdf',
        });
        expect(index.attachmentId).toBeUndefined();
        expect(records()).toEqual([]);
        expect([...system.files.keys()]).toEqual(['/original/report.pdf']);
    });

    it('user sees a case-insensitive image MIME type and an image preview', async () => {
        const index = await draft('image', '/original/photo.JPG');
        expect(index.mimeType).toBe('image/jpeg');
        expect(index.preview).toBe('asset:///original/photo.JPG');
    });

    it('user attaches an extensionless image then its MIME type comes from the file signature', async () => {
        const png = new Uint8Array(32);
        png.set([137, 80, 78, 71, 13, 10, 26, 10]);
        system.files.set('/original/photo', png);

        const index = await createAttachment('image', '/original/photo');

        expect(index.mimeType).toBe('image/png');
        expect(index.preview).toBe('asset:///original/photo');
    });

    it('user attaches a directory by reference without copying its contents', async () => {
        system.directories.add('/documents');
        const index = await createAttachment('file', '/documents');
        await persistPreparedAttachment(index);
        expect(index.path).toBe('/documents');
        expect(index.mimeType).toBe('application/x-directory');
        expect(records()).toHaveLength(1);
        expect([...system.files]).toEqual([]);
    });
});

describe('given an attachment is sent', () => {
    it('user reopens the captured content even after changing the external source', async () => {
        const index = await draft();
        await persistPreparedAttachment(index);
        system.files.set('/original/report.pdf', new Uint8Array([9, 9]));
        expect(system.files.get(index.path)).toEqual(sample);
        expect(records()).toHaveLength(1);
        expect(index.attachmentId).toBeGreaterThan(0);
        expect(index.hash).toBe(digest(sample));
    });

    it('user resends the same content without another record or modifying the saved bytes', async () => {
        const first = await draft();
        await persistPreparedAttachment(first);
        const savedBytes = system.files.get(first.path);
        const second = await draft();
        await persistPreparedAttachment(second);
        expect(second.attachmentId).toBe(first.attachmentId);
        expect(system.files.get(first.path)).toBe(savedBytes);
        expect(records()).toHaveLength(1);
    });

    it('user gets one captured snapshot when preparing before a transaction', async () => {
        const index = await draft();
        await prepareAttachmentForPersistence(index);
        system.files.set('/original/report.pdf', new Uint8Array([8, 8]));
        await persistPreparedAttachment(index);
        expect(system.files.get(index.path)).toEqual(sample);
        expect(records()).toHaveLength(1);
    });

    it('user gets an unavailable-file error instead of an empty saved attachment', async () => {
        const index = await draft();
        system.files.delete(index.path);
        await expect(persistPreparedAttachment(index)).rejects.toThrow('source unavailable');
        expect(records()).toEqual([]);
    });
});

class NormalizingCanvas {
    constructor(
        public width: number,
        public height: number
    ) {}
    getContext() {
        return { save() {}, restore() {}, fillRect() {}, drawImage() {}, fillStyle: '' };
    }
    async convertToBlob({ type }: { type: string }) {
        return new Blob([new Uint8Array([9, 9])], {
            type: type === 'image/png' ? 'unsupported' : type,
        });
    }
}

describe('given an oversized image or tool media is supplied', () => {
    it('user stores the existing normalized image policy without changing original bytes', async () => {
        vi.stubGlobal('createImageBitmap', async () => ({ width: 4000, height: 2000, close() {} }));
        vi.stubGlobal('OffscreenCanvas', NormalizingCanvas);
        const index = await draft('image', '/original/photo.png');
        await persistPreparedAttachment(index);
        expect(index.mimeType).toBe('image/jpeg');
        expect(index.size).toBe(2);
        expect(system.files.get(index.path)).toEqual(new Uint8Array([9, 9]));
        expect(system.files.get('/original/photo.png')).toEqual(sample);
    });

    it('user preserves this media name and origin when its bytes were already stored', async () => {
        await createPersistedAttachmentFromData({
            type: 'image',
            name: 'first.png',
            originPath: 'tool://first',
            data: sample,
        });
        const second = await createPersistedAttachmentFromData({
            type: 'image',
            name: 'second.png',
            originPath: 'tool://second',
            data: sample,
        });
        expect(second).toMatchObject({ name: 'second.png', originPath: 'tool://second', size: 4 });
        expect(records()).toHaveLength(1);
        expect(system.files.get(second.path)).toEqual(sample);
    });

    it('user cannot silently reuse a corrupted saved file', async () => {
        const hash = digest(sample);
        const path = targetPath('image', hash);
        system.files.set(path, new Uint8Array([8, 8]));
        await expect(
            createPersistedAttachmentFromData({
                type: 'image',
                name: 'image.png',
                originPath: 'tool://image',
                data: sample,
            })
        ).rejects.toThrow('storage_corrupt_attachment');
        expect(system.files.get(path)).toEqual(new Uint8Array([8, 8]));
        expect(records()).toEqual([]);
    });
});

describe('given a stored conversation is reopened', () => {
    it('user reopens a queued attachment by hash and gets its saved bytes with the queue name and origin', async () => {
        const index = await draft();
        await persistPreparedAttachment(index);
        const restored = await hydratePersistedAttachmentByHash(index.hash!, {
            name: 'renamed.pdf',
            originPath: '/queued/original.pdf',
        });
        expect(restored).toMatchObject({
            attachmentId: index.attachmentId,
            path: index.path,
            name: 'renamed.pdf',
            originPath: '/queued/original.pdf',
        });
        expect(system.files.get(restored!.path)).toEqual(sample);
        await expect(hydratePersistedAttachmentByHash('missing')).resolves.toBeNull();
    });
    it('user gets the same attachment path and per-message origin restored', async () => {
        const index = await draft('image', '/original/photo.png');
        const record = await persistPreparedAttachment(index);
        const restored = await hydratePersistedAttachments([
            {
                ...record,
                message_id: 1,
                sort_order: 0,
                tool_call_id: null,
                tool_kind: null,
                origin_path: '/per-message/original.png',
            },
        ]);
        expect(restored[0]).toMatchObject({
            attachmentId: record.id,
            path: index.path,
            originPath: '/per-message/original.png',
        });
        expect(system.files.get(restored[0]!.path)).toEqual(sample);
    });

    it('user keeps an empty attachment list when the message contained no media', async () => {
        expect(await hydratePersistedAttachments([])).toEqual([]);
    });
});

describe('assistant original publication and authorized replay', () => {
    it('user publishes a new original without renderer access to hidden staging files and reads the exact bytes', async () => {
        const bytes = Uint8Array.from(
            Buffer.from(
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',
                'base64'
            )
        );
        const signal = new AbortController().signal;
        const asset = await publishOriginalImage(
            { id: 'original', mediaType: 'image/png', data: bytes },
            signal
        );
        expect(asset.size).toBe(bytes.length);
        expect(records()).toHaveLength(1);
        await expect(readOriginalImage(asset, signal)).resolves.toEqual(bytes);
        await expect(previewOriginalImage(asset)).resolves.toBe(
            `asset:///cache/thumbnails/${digest(bytes).slice(0, 32)}.png`
        );
        await expect(previewOriginalImage(asset, 'original')).resolves.toBe(
            `asset://${targetPath('image', digest(bytes))}`
        );
        expect(system.files.get(targetPath('image', digest(bytes)))).toEqual(bytes);
    });

    it('user reuses the same pixels twice and each occurrence recovers its own Google signature', async () => {
        const { assistantProviderOptions, publishAssistantImage, createAssistantImageResolver } =
            await import('@/app/workflows/agent/assistantMedia');
        database.exec(
            "INSERT INTO providers(id,name,driver,api_endpoint,logo) VALUES(44,'Images','google','https://fixture.test','')"
        );
        const profile = {
            providerId: 44,
            driver: 'google' as const,
            apiEndpoint: 'https://fixture.test',
            config: null,
        };
        const bytes = Uint8Array.from(
            Buffer.from(
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',
                'base64'
            )
        );
        const signal = new AbortController().signal;
        const publish = (signature: string) =>
            publishAssistantImage(
                {
                    id: 'provider-file',
                    mediaType: 'image/png',
                    data: bytes,
                    providerOptions: { google: { thoughtSignature: signature } },
                },
                profile,
                'image-model',
                signal
            );
        const one = await publish('first');
        const two = await publish('second');
        expect(one.key).toBe(two.key);
        expect(one.name).not.toBe(two.name);
        expect(records()).toHaveLength(1);
        await expect(assistantProviderOptions(one, profile, 'image-model')).resolves.toEqual({
            google: { thoughtSignature: 'first' },
        });
        await expect(assistantProviderOptions(two, profile, 'image-model')).resolves.toEqual({
            google: { thoughtSignature: 'second' },
        });
        await expect(
            assistantProviderOptions(
                one,
                { ...profile, apiEndpoint: 'https://changed.test' },
                'image-model'
            )
        ).rejects.toMatchObject({ code: 'UNSUPPORTED_INPUT' });
        const { DEFAULT_PRIVACY_FILTER_SETTINGS } = await import('@/modules/privacy/public');
        let enabled = false;
        const resolve = createAssistantImageResolver({
            initialize: async () => {},
            getPrivacyFilterSettings: () => ({ ...DEFAULT_PRIVACY_FILTER_SETTINGS, enabled }),
        });
        await expect(resolve(profile, one, { model: 'image-model', signal })).resolves.toEqual({
            data: bytes,
            mediaType: 'image/png',
        });
        enabled = true;
        await expect(resolve(profile, two, { model: 'image-model', signal })).rejects.toMatchObject(
            { code: 'UNSUPPORTED_INPUT' }
        );
    });

    it('user reads a generated image preview for a non-Google model without a Google continuation signature', async () => {
        const {
            assistantProviderOptions,
            publishAssistantImage,
            createAssistantImagePathResolver,
            createAssistantImageResolver,
        } = await import('@/app/workflows/agent/assistantMedia');
        database.exec(
            "INSERT INTO providers(id,name,driver,api_endpoint,logo) VALUES(45,'Chat','openai-compatible','https://fixture.test','')"
        );
        const profile = {
            providerId: 45,
            driver: 'openai-compatible' as const,
            apiEndpoint: 'https://fixture.test',
            config: null,
        };
        const bytes = Uint8Array.from(
            Buffer.from(
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',
                'base64'
            )
        );
        const signal = new AbortController().signal;
        const asset = await publishAssistantImage(
            {
                id: 'provider-file',
                mediaType: 'image/png',
                data: bytes,
            },
            profile,
            'deepseek-v4.1-flash',
            signal
        );
        const { DEFAULT_PRIVACY_FILTER_SETTINGS } = await import('@/modules/privacy/public');
        const resolve = createAssistantImageResolver({
            initialize: async () => {},
            getPrivacyFilterSettings: () => DEFAULT_PRIVACY_FILTER_SETTINGS,
        });
        const previewBytes = Uint8Array.from(
            Buffer.from(
                'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP8z8Dwn4GBgQEADQUCAOAHawIAAAAASUVORK5CYII=',
                'base64'
            )
        );
        system.files.set(`/cache/thumbnails/${digest(bytes).slice(0, 32)}.png`, previewBytes);

        await expect(
            assistantProviderOptions(asset, profile, 'deepseek-v4.1-flash')
        ).resolves.toBeUndefined();
        await expect(
            resolve(profile, asset, { model: 'deepseek-v4.1-flash', signal })
        ).resolves.toEqual({
            data: previewBytes,
            mediaType: 'image/png',
        });
        const resolvePath = createAssistantImagePathResolver({
            initialize: async () => {},
            getPrivacyFilterSettings: () => DEFAULT_PRIVACY_FILTER_SETTINGS,
        });
        await expect(resolvePath(profile, asset, { signal })).resolves.toBe(
            targetPath('image', digest(bytes))
        );
    });
});
