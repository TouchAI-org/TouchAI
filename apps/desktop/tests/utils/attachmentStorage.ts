import { createHash } from 'node:crypto';

import { mockTauriCommand } from './tauri';

export function installAttachmentStorage(files: Map<string, Uint8Array>) {
    mockTauriCommand('get_app_directory_path', '/fixture/cache');
    mockTauriCommand('storage_hold', 'attachment-fixture-activity');
    mockTauriCommand('storage_release', undefined);
    mockTauriCommand('storage_publish_attachment_bytes', (payload, options) => {
        const bytes = payload as Uint8Array;
        const headers = new Headers(options?.headers);
        const attachmentType = headers.get('x-touchai-attachment-type');
        if (!(bytes instanceof Uint8Array) || !attachmentType)
            throw new Error('storage_invalid_payload');
        const hash = createHash('sha256').update(bytes).digest('hex');
        const target = `/fixture/cache/attachments/${attachmentType === 'image' ? 'images' : 'files'}/${hash.slice(0, 3)}/${hash}`;
        const existing = files.get(target);
        if (existing && createHash('sha256').update(existing).digest('hex') !== hash)
            throw new Error('storage_corrupt_attachment');
        if (!existing) files.set(target, bytes.slice());
        return { hash, path: target, size: bytes.byteLength };
    });
    mockTauriCommand('storage_publish_attachment', (payload: unknown) => {
        const { attachmentType, sourcePath, expectedHash } = payload as {
            attachmentType: 'image' | 'file';
            sourcePath: string;
            expectedHash?: string;
        };
        const bytes = files.get(sourcePath);
        if (!bytes) throw new Error('source unavailable');
        const hash = createHash('sha256').update(bytes).digest('hex');
        if (expectedHash && hash !== expectedHash) throw new Error('storage_corrupt_attachment');
        const target = `/fixture/cache/attachments/${attachmentType === 'image' ? 'images' : 'files'}/${hash.slice(0, 3)}/${hash}`;
        const existing = files.get(target);
        if (existing && createHash('sha256').update(existing).digest('hex') !== hash)
            throw new Error('storage_corrupt_attachment');
        if (!existing) files.set(target, bytes.slice());
        if (sourcePath.includes('/.staging/')) files.delete(sourcePath);
        return { hash, path: target, size: bytes.byteLength };
    });
}
