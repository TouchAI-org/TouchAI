import {
    AiError,
    AiErrorCode,
    type ModelAssetReference,
    type ModelMedia,
} from '@touchai/models/contracts';
import { imageSize } from 'image-size';

import { convertFileSrc, copyFile, exists, stat } from '@/platform/files';
import { save } from '@/platform/files/dialogs';
import { withStorageActivity } from '@/platform/native/storageActivity';

import { readAttachmentBuffer } from './content.io';
import { MAX_IMAGE_SOURCE_BYTES } from './limits';
import { createOriginalImageRecord, hydratePersistedAttachmentByHash } from './storage.io';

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
async function originalPath(asset: ModelAssetReference) {
    const match = /^([1-9]\d*):([0-9a-f]{64})$/.exec(asset.key);
    if (
        !match ||
        !extensions[asset.mediaType] ||
        !/^image-[0-9a-f-]{36}\.(png|jpg|webp|gif)$/.test(asset.name) ||
        !asset.name.endsWith(`.${extensions[asset.mediaType]}`)
    )
        throw invalid();
    const row = await hydratePersistedAttachmentByHash(match[2]!);
    if (
        !row ||
        row.type !== 'image' ||
        row.attachmentId !== Number(match[1]) ||
        row.mimeType !== asset.mediaType ||
        row.size !== asset.size ||
        !row.size ||
        row.size > MAX_IMAGE_SOURCE_BYTES ||
        !(await exists(row.path)) ||
        (await stat(row.path)).size !== row.size
    )
        throw invalid();
    return row.path;
}
export const previewOriginalImage = (asset: ModelAssetReference) =>
    withStorageActivity(async () => convertFileSrc(await originalPath(asset)));
export const readOriginalImage = (asset: ModelAssetReference, signal: AbortSignal) =>
    withStorageActivity(async () => {
        const data = new Uint8Array(await readAttachmentBuffer(await originalPath(asset), signal));
        signal.throwIfAborted();
        validateRaster({ mediaType: asset.mediaType, data });
        return data;
    });
export async function saveOriginalImage(asset: ModelAssetReference) {
    await originalPath(asset);
    const destination = await save({
        defaultPath: asset.name,
        filters: [{ name: asset.mediaType, extensions: [extensions[asset.mediaType]!] }],
    });
    if (!destination) return false;
    return withStorageActivity(async () => {
        await copyFile(await originalPath(asset), destination);
        return true;
    });
}
