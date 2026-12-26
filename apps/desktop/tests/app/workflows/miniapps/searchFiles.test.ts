import { webcrypto } from 'node:crypto';

import { afterEach, expect, it, vi } from 'vitest';

import {
    captureMiniappSearchFiles,
    persistMiniappSearchFiles,
} from '@/app/workflows/miniapps/searchFiles';

import { installAttachmentStorage } from '../../../utils/attachmentStorage';
import { miniappDatabase } from '../../../utils/miniappDatabase';
import { mockTauriCommand } from '../../../utils/tauri';

afterEach(() => vi.unstubAllGlobals());

it('user given an uncached image when selecting it then bounded bytes use the existing attachment cache and database', async () => {
    const database = miniappDatabase();
    installAttachmentStorage(new Map<string, Uint8Array>());
    vi.stubGlobal('crypto', webcrypto);
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array([1, 2, 3])));
    mockTauriCommand('get_app_directory_path', 'C:/fixture/cache');
    mockTauriCommand('plugin:path|join', (payload: unknown) =>
        (payload as { paths: string[] }).paths.join('/')
    );
    mockTauriCommand('plugin:fs|exists', false);
    try {
        const result = await persistMiniappSearchFiles(
            [
                {
                    id: 'image',
                    name: 'sample.png',
                    type: 'image',
                    path: 'C:/chosen/sample.png',
                    originPath: 'C:/chosen/sample.png',
                },
            ],
            new AbortController().signal
        );
        expect(result).toEqual([
            {
                id: 'image',
                attachmentId: expect.any(Number),
                hash: '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81',
            },
        ]);
        expect(database.prepare('SELECT type,original_name,size FROM attachments').all()).toEqual([
            { type: 'image', original_name: 'sample.png', size: 3 },
        ]);
        vi.stubGlobal('fetch', async () => new Response(new Uint8Array(1024 * 1024 + 1)));
        await expect(
            persistMiniappSearchFiles(
                [
                    {
                        id: 'large',
                        name: 'large.png',
                        type: 'image',
                        path: 'C:/chosen/large.png',
                        originPath: 'C:/chosen/large.png',
                    },
                ],
                new AbortController().signal
            )
        ).rejects.toThrow('FILE_LIMIT');
        expect(database.prepare('SELECT count(*) AS total FROM attachments').get()).toEqual({
            total: 1,
        });
    } finally {
        database.close();
    }
});

it('user given selected attachment identities when preparing a launch then shares only the captured cached identity and no path', async () => {
    const selected = [{ id: 'chosen', name: 'report.txt', kind: 'file' as const }];
    const original = {
        id: 'chosen',
        name: 'report.txt',
        type: 'file' as const,
        path: 'C:/private/report.txt',
        originPath: 'C:/private/report.txt',
        attachmentId: 7,
        hash: 'a'.repeat(64),
        size: 12,
    };
    const captured = captureMiniappSearchFiles(selected, [
        original,
        { ...original, id: 'other', attachmentId: 8 },
    ]);
    original.attachmentId = 99;
    original.path = 'C:/changed';
    expect(await persistMiniappSearchFiles(captured, new AbortController().signal)).toEqual([
        { id: 'chosen', attachmentId: 7, hash: 'a'.repeat(64) },
    ]);
});

it('user given stale oversized or cancelled selection when preparing files then no file is shared', async () => {
    const original = {
        id: 'chosen',
        name: 'report.txt',
        type: 'file' as const,
        path: 'C:/private/report.txt',
        originPath: 'C:/private/report.txt',
        attachmentId: 7,
        hash: 'a'.repeat(64),
        size: 12,
    };
    expect(() =>
        captureMiniappSearchFiles([{ id: 'unknown', name: 'report.txt', kind: 'file' }], [original])
    ).toThrow();
    expect(() =>
        captureMiniappSearchFiles([{ id: 'chosen', name: 'changed', kind: 'file' }], [original])
    ).toThrow();
    expect(() =>
        captureMiniappSearchFiles(
            [{ id: 'chosen', name: 'report.txt', kind: 'file' }],
            [{ ...original, size: 1024 * 1024 + 1 }]
        )
    ).toThrow();
    const abort = new AbortController();
    abort.abort();
    await expect(persistMiniappSearchFiles([original], abort.signal)).rejects.toBeDefined();
});
