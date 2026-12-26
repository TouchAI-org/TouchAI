// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import { convertFileSrc } from '@tauri-apps/api/core';

import type { MiniappSearchInvocation } from '@/app/workflows/miniapps/contracts';
import { type AttachmentIndex, createPersistedAttachmentFromData } from '@/modules/attachments';
import { log } from '@/platform/diagnostics/index';
import type { NativeMiniappSelectedFile } from '@/platform/native/miniapps';
import { MiniappContractError } from '@/types/miniapp/errors';

const MAX_BYTES = 1024 * 1024;
type Selection = NonNullable<MiniappSearchInvocation['input']>['files'];

/** Capture the host's selected identities before catalog reads or permission review. */
export function captureMiniappSearchFiles(
    selection: Selection,
    attachments: readonly AttachmentIndex[]
): AttachmentIndex[] {
    if (selection.length > 8 || new Set(selection.map((file) => file.id)).size !== selection.length)
        throw new MiniappContractError('INVALID_PARAMS');
    return selection.map((selected) => {
        const file = attachments.find((file) => file.id === selected.id);
        if (!file || file.name !== selected.name || file.type !== selected.kind)
            throw new MiniappContractError('STALE_RESULT');
        if (
            file.size !== undefined &&
            (!Number.isSafeInteger(file.size) || file.size < 0 || file.size > MAX_BYTES)
        )
            throw new MiniappContractError('INVALID_PARAMS');
        return { ...file };
    });
}

async function readSelectedFile(file: AttachmentIndex, signal: AbortSignal): Promise<Uint8Array> {
    const response = await fetch(convertFileSrc(file.path), { signal });
    if (!response.ok || !response.body) throw new Error('FILE_UNREADABLE');
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
        while (true) {
            signal.throwIfAborted();
            const next = await reader.read();
            if (next.done) break;
            size += next.value.byteLength;
            if (size > MAX_BYTES) throw new Error('FILE_LIMIT');
            chunks.push(next.value);
        }
    } catch (error) {
        await reader
            .cancel()
            .catch(() => log.warn('[Miniapp] Selected-file stream cleanup failed'));
        throw error;
    } finally {
        reader.releaseLock();
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return bytes;
}

export async function persistMiniappSearchFiles(
    files: readonly AttachmentIndex[],
    signal: AbortSignal
): Promise<NativeMiniappSelectedFile[]> {
    signal.throwIfAborted();
    if (files.length > 8) throw new MiniappContractError('INVALID_PARAMS');
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, 30000);
    try {
        const selected: NativeMiniappSelectedFile[] = [];
        for (const file of files) {
            controller.signal.throwIfAborted();
            const cached =
                file.attachmentId && file.hash
                    ? file
                    : await createPersistedAttachmentFromData({
                          type: file.type,
                          name: file.name,
                          originPath: file.originPath,
                          mimeType: file.mimeType,
                          data: await readSelectedFile(file, controller.signal),
                      });
            controller.signal.throwIfAborted();
            if (
                !cached.attachmentId ||
                !Number.isSafeInteger(cached.attachmentId) ||
                !cached.hash ||
                !/^[a-f0-9]{64}$/u.test(cached.hash)
            )
                throw new MiniappContractError('INVALID_SNAPSHOT');
            selected.push({ id: file.id, attachmentId: cached.attachmentId, hash: cached.hash });
        }
        return selected;
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
    }
}
