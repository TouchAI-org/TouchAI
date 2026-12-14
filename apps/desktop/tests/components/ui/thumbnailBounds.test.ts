import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    croppedThumbnailBounds,
    thumbnailSourceFromElement,
} from '@/components/ui/image-preview/thumbnailBounds';

afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
});

function roundedLayer(radius: number) {
    const layer = document.createElement('div');
    layer.style.overflowX = 'hidden';
    layer.style.overflowY = 'hidden';
    for (const corner of [
        'borderTopLeftRadius',
        'borderTopRightRadius',
        'borderBottomRightRadius',
        'borderBottomLeftRadius',
    ] as const)
        layer.style[corner] = `${radius}px`;
    return layer;
}

describe('given image thumbnails inside rounded clipping layers', () => {
    it('user opens a generated image with the rounded shape of its canvas rather than the square image element', () => {
        const canvas = roundedLayer(16);
        const image = document.createElement('img');
        canvas.append(image);
        document.body.append(canvas);
        const bounds = new DOMRect(100, 60, 240, 240);
        vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(bounds);
        vi.spyOn(image, 'getBoundingClientRect').mockReturnValue(bounds);

        const source = thumbnailSourceFromElement(image);

        expect(source?.borderRadius).toBe('16px 16px 16px 16px / 16px 16px 16px 16px');
    });

    it.each([
        [0, '16px 0px 0px 16px / 16px 0px 0px 16px'],
        [1, '0px 16px 16px 0px / 0px 16px 16px 0px'],
    ] as const)(
        'user opens attachment %i in a joined image row with only the outer corners rounded',
        (index, radius) => {
            const group = roundedLayer(16);
            const image = document.createElement('img');
            group.append(image);
            document.body.append(group);
            vi.spyOn(group, 'getBoundingClientRect').mockReturnValue(
                new DOMRect(100, 60, 480, 240)
            );
            vi.spyOn(image, 'getBoundingClientRect').mockReturnValue(
                new DOMRect(100 + index * 240, 60, 240, 240)
            );

            expect(thumbnailSourceFromElement(image)?.borderRadius).toBe(radius);
        }
    );

    it('user opens a square image without inheriting unrelated rounding from the surrounding window', () => {
        const window = roundedLayer(20);
        const image = document.createElement('img');
        window.append(image);
        document.body.append(window);
        vi.spyOn(window, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 750, 660));
        vi.spyOn(image, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 60, 240, 240));

        expect(thumbnailSourceFromElement(image)?.borderRadius).toBe(
            '0px 0px 0px 0px / 0px 0px 0px 0px'
        );
    });
});

describe('given a wide image cropped inside a square thumbnail', () => {
    it('user sees the preview grow from the crop visible in the conversation', () => {
        expect(
            croppedThumbnailBounds(
                {
                    left: 100,
                    top: 60,
                    width: 240,
                    height: 240,
                    imageWidth: 400,
                    imageHeight: 200,
                },
                { left: 20, top: 10 }
            )
        ).toEqual({
            x: -40,
            y: 50,
            w: 480,
            innerRect: {
                w: 240,
                h: 240,
                x: -120,
                y: 0,
            },
        });
    });
});
