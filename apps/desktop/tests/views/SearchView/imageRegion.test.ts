import { describe, expect, it } from 'vitest';

import { expandedImageBounds } from '@/components/ui/image-generation/region';

describe('given an original in the region editor', () => {
    it('user extends the left and bottom edges then the original keeps its pixel dimensions and moves right', () => {
        expect(expandedImageBounds(640, 320, { left: 128, bottom: 64, right: 0, top: 0 })).toEqual({
            width: 768,
            height: 384,
            x: 128,
            y: 0,
        });
    });

    it('user edits inside the original then the mask has exactly the original dimensions', () => {
        expect(expandedImageBounds(1536, 1024, { left: 0, bottom: 0, right: 0, top: 0 })).toEqual({
            width: 1536,
            height: 1024,
            x: 0,
            y: 0,
        });
    });

    it.each([-1, Infinity, 0.5, 1_000_000])(
        'user enters an invalid expansion of %s pixels then allocation is rejected',
        (left) => {
            expect(() =>
                expandedImageBounds(1536, 1024, { left, right: 0, top: 0, bottom: 0 })
            ).toThrow(RangeError);
        }
    );
});
