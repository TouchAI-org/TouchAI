import type { Index } from '@/app/api/attachments/presentation';
import type { PreparedRegionMask } from '@/components/ui/image-generation/region';

import type { ImageReferenceRegion } from './imageComposer';

export interface ApplyGeneratedImageReferenceOptions {
    readBytes: () => Promise<Uint8Array>;
    region?: ImageReferenceRegion;
    instruction?: string;
    persistAttachment: (bytes: Uint8Array) => Promise<Index>;
    prepareRegion: (attachment: Index, region: ImageReferenceRegion) => Promise<PreparedRegionMask>;
    isCurrent: () => boolean;
    commit: (result: {
        attachment: Index;
        region?: PreparedRegionMask;
        instruction: string;
    }) => void;
    onAttachmentError: (error: unknown) => void;
    onRegionError: (error: unknown) => void;
}

export async function applyGeneratedImageReference(
    options: ApplyGeneratedImageReferenceOptions
): Promise<boolean> {
    let bytes: Uint8Array;
    try {
        bytes = await options.readBytes();
    } catch (error) {
        options.onAttachmentError(error);
        return false;
    }
    if (!options.isCurrent()) return false;

    let attachment: Index;
    try {
        attachment = await options.persistAttachment(bytes);
    } catch (error) {
        options.onAttachmentError(error);
        return false;
    }
    if (!options.isCurrent()) return false;

    const region = options.region;
    const needsRegion = Boolean(region?.mask || region?.strokes?.length || region?.expand);
    let preparedRegion: PreparedRegionMask | undefined;
    if (needsRegion && region) {
        try {
            preparedRegion = await options.prepareRegion(attachment, region);
        } catch (error) {
            options.onRegionError(error);
            return false;
        }
        if (!options.isCurrent()) return false;
    }

    options.commit({
        attachment,
        region: preparedRegion,
        instruction: options.instruction ?? '',
    });
    return true;
}
