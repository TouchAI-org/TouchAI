import { describe, expect, it } from 'vitest';

import type { ModelOption } from '@/app/api/models/selection';
import { type ImageDraft, sanitizeImageDraft } from '@/views/SearchView/composables/imageComposer';

type ImageControls = NonNullable<ModelOption['imageControls']>;

function controls(overrides: Partial<ImageControls> = {}): ImageControls {
    return {
        edit: true,
        mask: true,
        size: true,
        quality: true,
        sizes: ['1024x1024', '1536x1024'],
        customSizes: false,
        maxCount: 4,
        ...overrides,
    };
}

const region = {
    attachmentId: 'image-1',
    mask: new Uint8Array([1, 2, 3]),
    width: 1024,
    height: 1024,
};
const attachment = { id: 'image-1', type: 'image' };

describe('given an image draft when the selected model changes', () => {
    it('user switches to a text model then the image draft is cleared', () => {
        const draft: ImageDraft = {
            count: 2,
            size: '1536x1024',
            quality: 'high',
            region,
        };
        expect(sanitizeImageDraft(draft, undefined, [attachment])).toEqual({});
    });

    it('user switches to a more limited image model then unsupported size count and region are removed', () => {
        const draft: ImageDraft = {
            count: 4,
            size: '1536x1024',
            quality: 'high',
            region,
        };
        expect(
            sanitizeImageDraft(
                draft,
                controls({ maxCount: 2, sizes: ['1024x1024'], mask: false }),
                [attachment]
            )
        ).toEqual({ quality: 'high' });
    });

    it('user switches between capable image models then valid size count quality and region are retained', () => {
        const draft: ImageDraft = {
            count: 2,
            size: '1536x1024',
            quality: 'medium',
            region,
        };
        expect(sanitizeImageDraft(draft, controls(), [attachment])).toEqual(draft);
    });

    it('user removes the region image or starts a model without mask editing then only the region is removed', () => {
        const draft: ImageDraft = {
            count: 2,
            size: '1024x1024',
            quality: 'low',
            region,
        };
        expect(sanitizeImageDraft(draft, controls(), [])).toEqual({
            count: 2,
            size: '1024x1024',
            quality: 'low',
        });
        expect(
            sanitizeImageDraft(draft, controls(), [{ id: 'image-1', type: 'file' }])
        ).not.toHaveProperty('region');
    });

    it('user switches to a model without size quality or batch controls then unsupported values are removed', () => {
        const draft: ImageDraft = {
            count: 1,
            size: '1536x1024',
            quality: 'high',
        };
        expect(
            sanitizeImageDraft(draft, controls({ size: false, quality: false, maxCount: 1 }), [])
        ).toEqual({ count: 1 });
        expect(
            sanitizeImageDraft(
                { size: '2016x864' },
                controls({ sizes: undefined, customSizes: true }),
                []
            )
        ).toEqual({ size: '2016x864' });
    });
});
