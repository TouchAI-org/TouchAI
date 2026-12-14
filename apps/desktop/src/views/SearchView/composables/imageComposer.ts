import { isImageSizeAllowed } from '@touchai/models/catalog';
import type { InjectionKey, Ref } from 'vue';

import type { StartSessionTaskOptions } from '@/app/api/agent/contracts';
import type { ModelAssetReference } from '@/app/api/models/operations';
import type { ModelOption } from '@/app/api/models/selection';
import type { RegionRect } from '@/components/ui/image-generation/region';
import type { RegionStroke } from '@/components/ui/image-generation/regionStrokes';

export type ImageDraft = NonNullable<StartSessionTaskOptions['image']>;

export function sanitizeImageDraft(
    draft: ImageDraft,
    controls: ModelOption['imageControls'] | undefined,
    attachments: ReadonlyArray<{ id: string; type: string }>
): ImageDraft {
    if (!controls) return {};
    const sanitized: ImageDraft = {};
    if (
        draft.count !== undefined &&
        Number.isInteger(draft.count) &&
        draft.count >= 1 &&
        draft.count <= controls.maxCount
    ) {
        sanitized.count = draft.count;
    }
    if (draft.size !== undefined && controls.size && isImageSizeAllowed(draft.size, controls)) {
        sanitized.size = draft.size;
    }
    if (
        draft.quality !== undefined &&
        controls.quality &&
        ['low', 'medium', 'high'].includes(draft.quality)
    ) {
        sanitized.quality = draft.quality;
    }
    if (
        draft.region &&
        controls.mask &&
        attachments.some(
            (attachment) =>
                attachment.id === draft.region!.attachmentId && attachment.type === 'image'
        )
    ) {
        sanitized.region = draft.region;
    }
    return sanitized;
}

/** What the region editor produces: a mask over the source and/or a baked base image. */
export interface ImageReferenceRegion {
    mask?: Uint8Array;
    base?: Uint8Array;
    strokes?: RegionStroke[];
    expand?: RegionRect;
}

export const imageComposerKey: InjectionKey<{
    controls: Readonly<Ref<ModelOption['imageControls']>>;
    reference(
        asset: ModelAssetReference,
        region?: ImageReferenceRegion,
        instruction?: string
    ): void;
}> = Symbol('image-composer');
