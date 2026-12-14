import {
    AiError,
    AiErrorCode,
    type ModelAssetReference,
    type ModelMedia,
} from '@touchai/models/contracts';
import { imageSize } from 'image-size';

import { convertFileSrc, copyFile, exists, stat } from '@/platform/files';
import { save } from '@/platform/files/dialogs';
import { native } from '@/platform/native';
import { withStorageActivity } from '@/platform/native/storageActivity';

import { readAttachmentBuffer } from './content.io';
import { MAX_IMAGE_SOURCE_BYTES } from './limits';
import { createOriginalImageRecord, hydratePersistedAttachmentByHash } from './storage.io';
import type { AttachmentIndex } from './types';

const extensions: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
};
function invalid() {
    return new AiError(AiErrorCode.INVALID_RESPONSE);
}
function validateRaster(media: Pick<ModelMedia, 'data' | 'mediaType'>) {
    if (
        !extensions[media.mediaType] ||
        !media.data.length ||
        media.data.length > MAX_IMAGE_SOURCE_BYTES
    )
        throw invalid();
    const { type, width, height } = imageSize(media.data);
    if (type !== extensions[media.mediaType] || !width || !height || width * height > 40_000_000)
        throw invalid();
}

export async function readImageReference(attachment: AttachmentIndex, signal: AbortSignal) {
    signal.throwIfAborted();
    if (attachment.type !== 'image' || (await stat(attachment.path)).size > MAX_IMAGE_SOURCE_BYTES)
        throw invalid();
    const data = new Uint8Array(await readAttachmentBuffer(attachment.path, signal));
    const type = imageSize(data).type;
    validateRaster({ data, mediaType: type === 'jpg' ? 'image/jpeg' : `image/${type}` });
    return data;
}

export async function readAttachmentImageDimensions(
    attachment: AttachmentIndex,
    signal?: AbortSignal
): Promise<{ width: number; height: number }> {
    signal?.throwIfAborted();
    if (attachment.type !== 'image') throw invalid();
    const data = new Uint8Array(await readAttachmentBuffer(attachment.path, signal));
    signal?.throwIfAborted();
    if (!data.byteLength || data.byteLength > MAX_IMAGE_SOURCE_BYTES) throw invalid();
    const { width, height } = imageSize(data);
    if (!width || !height || width * height > 40_000_000) throw invalid();
    return { width, height };
}

export function validateRegionMask(mask: Uint8Array, source: Uint8Array) {
    validateRaster({ data: mask, mediaType: 'image/png' });
    const actual = imageSize(mask);
    const expected = imageSize(source);
    if (actual.width !== expected.width || actual.height !== expected.height) throw invalid();
}
function parseAssetKey(asset: ModelAssetReference): { id: number; hash: string } {
    const match = /^([1-9]\d*):([0-9a-f]{64})$/.exec(asset.key);
    if (!match) throw invalid();
    return { id: Number(match[1]), hash: match[2]! };
}
export async function publishOriginalImage(
    media: ModelMedia,
    signal: AbortSignal
): Promise<ModelAssetReference> {
    signal.throwIfAborted();
    validateRaster(media);
    const name = `image-${crypto.randomUUID()}.${extensions[media.mediaType]}`;
    return withStorageActivity(async () => {
        signal.throwIfAborted();
        const row = await createOriginalImageRecord(name, media.mediaType, media.data, signal);
        signal.throwIfAborted();
        if (
            row.type !== 'image' ||
            row.mime_type !== media.mediaType ||
            row.size !== media.data.byteLength
        )
            throw invalid();
        return { key: `${row.id}:${row.hash}`, mediaType: media.mediaType, name, size: row.size };
    });
}
async function originalFile(asset: ModelAssetReference): Promise<{ hash: string; path: string }> {
    const { id, hash } = parseAssetKey(asset);
    if (
        !extensions[asset.mediaType] ||
        !/^image-[0-9a-f-]{36}\.(png|jpg|webp|gif)$/.test(asset.name) ||
        !asset.name.endsWith(`.${extensions[asset.mediaType]}`)
    )
        throw invalid();
    const row = await hydratePersistedAttachmentByHash(hash);
    if (
        !row ||
        row.type !== 'image' ||
        row.attachmentId !== id ||
        row.mimeType !== asset.mediaType ||
        row.size !== asset.size ||
        !row.size ||
        row.size > MAX_IMAGE_SOURCE_BYTES ||
        !(await exists(row.path)) ||
        (await stat(row.path)).size !== row.size
    )
        throw invalid();
    return { hash, path: row.path };
}
export const previewOriginalImage = (
    asset: ModelAssetReference,
    variant: 'bounded' | 'original' = 'bounded'
) =>
    withStorageActivity(async () => {
        const original = await originalFile(asset);
        return variant === 'original'
            ? convertFileSrc(original.path)
            : convertFileSrc(await native.storage.imagePreview(original.hash));
    });
export const readOriginalImage = (asset: ModelAssetReference, signal: AbortSignal) =>
    withStorageActivity(async () => {
        const data = new Uint8Array(
            await readAttachmentBuffer((await originalFile(asset)).path, signal)
        );
        signal.throwIfAborted();
        validateRaster({ mediaType: asset.mediaType, data });
        return data;
    });
/**
 * Read the cached 512px preview instead of the original bytes. Non-Google
 * providers replay long image histories through the next user turn; keeping
 * those replays bounded avoids sending tens of megabytes every turn.
 */
export const readBoundedPreviewImage = (asset: ModelAssetReference, signal: AbortSignal) =>
    withStorageActivity(async () => {
        const { hash } = await originalFile(asset);
        signal.throwIfAborted();
        const path = await native.storage.imagePreview(hash);
        signal.throwIfAborted();
        const data = new Uint8Array(await readAttachmentBuffer(path, signal));
        signal.throwIfAborted();
        validateRaster({ mediaType: 'image/png', data });
        return data;
    });
export const resolveOriginalImagePath = (asset: ModelAssetReference, signal: AbortSignal) =>
    withStorageActivity(async () => {
        const { path } = await originalFile(asset);
        signal.throwIfAborted();
        return path;
    });
export async function saveOriginalImage(asset: ModelAssetReference) {
    await originalFile(asset);
    const destination = await save({
        defaultPath: asset.name,
        filters: [{ name: asset.mediaType, extensions: [extensions[asset.mediaType]!] }],
    });
    if (!destination) return false;
    return withStorageActivity(async () => {
        await copyFile((await originalFile(asset)).path, destination);
        return true;
    });
}

export const copyOriginalImage = (asset: ModelAssetReference) =>
    withStorageActivity(async () => {
        const { hash } = await originalFile(asset);
        await native.storage.copyOriginalImage(hash);
    });
