import type { InjectionKey, Ref } from 'vue';

import type { StartSessionTaskOptions } from '@/app/api/agent/contracts';
import type { ModelAssetReference } from '@/app/api/models/operations';
import type { ModelOption } from '@/app/api/models/selection';
import type { RegionStroke } from '@/components/ui/image-generation/regionStrokes';

export type ImageDraft = NonNullable<StartSessionTaskOptions['image']>;

/** What the region editor produces: a mask over the source and/or a baked base image. */
export interface ImageReferenceRegion {
    mask?: Uint8Array;
    base?: Uint8Array;
    strokes?: RegionStroke[];
}

export const imageComposerKey: InjectionKey<{
    controls: Readonly<Ref<ModelOption['imageControls']>>;
    reference(
        asset: ModelAssetReference,
        region?: ImageReferenceRegion,
        instruction?: string
    ): void;
}> = Symbol('image-composer');
