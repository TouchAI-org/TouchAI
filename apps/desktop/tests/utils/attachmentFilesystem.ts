import { createHash } from 'node:crypto';

import { vi } from 'vitest';

import { mockTauriCommand } from './tauri';

const filesystem = vi.hoisted(() => ({
    files: new Map<string, Uint8Array>(),
    directories: new Set<string>(),
}));
export const system = filesystem;

vi.mock('@tauri-apps/api/core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@tauri-apps/api/core')>()),
    convertFileSrc: (path: string) => `asset://${path}`,
}));
vi.mock('@tauri-apps/api/path', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@tauri-apps/api/path')>()),
    join: (...parts: string[]) => Promise.resolve(parts.join('/')),
}));
vi.mock('@tauri-apps/plugin-fs', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@tauri-apps/plugin-fs')>()),
    mkdir: async (path: string) => {
        if (path.split('/').some((segment) => segment.startsWith('.')))
            throw new Error('forbidden path');
        system.directories.add(path);
    },
    exists: async (path: string) => system.files.has(path) || system.directories.has(path),
    stat: async (path: string) => {
        if (system.directories.has(path)) return { isDirectory: true, isFile: false, size: 0 };
        const bytes = system.files.get(path);
        if (!bytes) throw new Error('source unavailable');
        return { isDirectory: false, isFile: true, size: bytes.byteLength };
    },
    copyFile: async (from: string, to: string) => {
        const bytes = system.files.get(from);
        if (!bytes) throw new Error('source unavailable');
        system.files.set(to, bytes.slice());
    },
    open: async (path: string) => {
        const bytes = system.files.get(path);
        if (!bytes) throw new Error('source unavailable');
        let offset = 0;
        let closed = false;
        return {
            async read(buffer: Uint8Array) {
                if (closed) throw new Error('File is closed');
                const chunk = bytes.subarray(offset, offset + buffer.length);
                buffer.set(chunk);
                offset += chunk.length;
                return chunk.length || null;
            },
            async close() {
                closed = true;
            },
        };
    },
    writeFile: async (path: string, bytes: Uint8Array) => {
        if (path.split('/').some((segment) => segment.startsWith('.')))
            throw new Error('forbidden path');
        system.files.set(path, bytes.slice());
    },
}));
vi.mock('tauri-plugin-fs-pro-api', async (importOriginal) => ({
    ...(await importOriginal<typeof import('tauri-plugin-fs-pro-api')>()),
    fullName: async (path: string) => path.split(/[\\/]/).pop() ?? '',
    icon: async () => '/icons/file.png',
    size: async (path: string) => system.files.get(path)?.byteLength ?? 0,
}));

export const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export const targetPath = (type: string, hash: string) =>
    `/cache/attachments/${type === 'image' ? 'images' : 'files'}/${hash.slice(0, 3)}/${hash}`;

export function installAttachmentFilesystem() {
    system.files.clear();
    system.directories.clear();
    mockTauriCommand('get_app_directory_path', '/cache');
    mockTauriCommand('storage_hold', 'fixture-activity');
    mockTauriCommand('storage_release', undefined);
    mockTauriCommand('storage_publish_attachment_bytes', (payload, options) => {
        const bytes = payload as Uint8Array;
        const headers = new Headers(options?.headers);
        const attachmentType = headers.get('x-touchai-attachment-type');
        if (!(bytes instanceof Uint8Array) || !attachmentType)
            throw new Error('storage_invalid_payload');
        const hash = digest(bytes);
        const path = targetPath(attachmentType, hash);
        const existing = system.files.get(path);
        if (existing && digest(existing) !== hash) throw new Error('storage_corrupt_attachment');
        if (!existing) system.files.set(path, bytes.slice());
        return { hash, path, size: bytes.byteLength };
    });
    mockTauriCommand('storage_publish_attachment', (payload: unknown) => {
        const { attachmentType, sourcePath, expectedHash } = payload as {
            attachmentType: string;
            sourcePath: string;
            expectedHash?: string;
        };
        const bytes = system.files.get(sourcePath);
        if (!bytes) throw new Error('source unavailable');
        const hash = digest(bytes);
        if (expectedHash && hash !== expectedHash) throw new Error('storage_corrupt_attachment');
        const path = targetPath(attachmentType, hash);
        const existing = system.files.get(path);
        if (existing && digest(existing) !== hash) throw new Error('storage_corrupt_attachment');
        if (!existing) system.files.set(path, bytes.slice());
        if (sourcePath.includes('/.staging/')) system.files.delete(sourcePath);
        return { hash, path, size: bytes.byteLength };
    });
    mockTauriCommand(
        'storage_image_preview',
        (payload: unknown) =>
            `/cache/thumbnails/${(payload as { hash: string }).hash.slice(0, 32)}.png`
    );
    vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
            const bytes = system.files.get(String(url).slice('asset://'.length));
            return bytes
                ? new Response(new Uint8Array(bytes).buffer)
                : new Response(null, { status: 404, statusText: 'Not Found' });
        })
    );
}
