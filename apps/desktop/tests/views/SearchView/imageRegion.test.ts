import { describe, expect, it, vi } from 'vitest';

import {
    expandedImageBounds,
    prepareRegionMask,
    scaleRegionRect,
} from '@/components/ui/image-generation/region';

function pngHeader(width: number, height: number) {
    const bytes = new Uint8Array(24);
    bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
    const view = new DataView(bytes.buffer);
    view.setUint32(8, 13);
    bytes.set([73, 72, 68, 82], 12);
    view.setUint32(16, width);
    view.setUint32(20, height);
    return bytes;
}

function createCanvasStub() {
    const context = {
        canvas: undefined as unknown as HTMLCanvasElement,
        fillStyle: '',
        globalCompositeOperation: 'source-over',
        imageSmoothingEnabled: false,
        imageSmoothingQuality: 'low',
        fillRect: vi.fn(),
        drawImage: vi.fn(),
        save: vi.fn(),
        restore: vi.fn(),
        beginPath: vi.fn(),
        arc: vi.fn(),
        fill: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        stroke: vi.fn(),
        lineCap: '',
        lineJoin: '',
        strokeStyle: '',
        lineWidth: 0,
    };
    const canvases: Array<{ width: number; height: number }> = [];
    const createElement = document.createElement.bind(document);
    const canvasSpy = vi.spyOn(document, 'createElement').mockImplementation((tagName) => {
        if (tagName === 'canvas') {
            const canvas = {
                width: 0,
                height: 0,
                getContext: () => context,
                toBlob: (callback: (blob: Blob | null) => void) =>
                    callback(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })),
            } as unknown as HTMLCanvasElement;
            context.canvas = canvas;
            canvases.push(canvas);
            return canvas;
        }
        return createElement(tagName);
    });
    return { context, canvases, canvasSpy };
}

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

describe('given an attachment resized to the inline image budget', () => {
    it('user retries a 21:9 expanded edit then the mask and expansion match the normalised attachment', async () => {
        const { context, canvasSpy } = createCanvasStub();
        try {
            const prepared = await prepareRegionMask({
                width: 2000,
                height: 686,
                expand: { x: 504, y: 0, width: 2016, height: 864 },
                sourceSize: { width: 2520, height: 864 },
            });

            expect(prepared).toMatchObject({
                width: 2000,
                height: 686,
                expand: { x: 400, y: 0, width: 1600, height: 686 },
            });
            expect(context.fillRect).toHaveBeenCalledWith(400, 0, 1600, 686);
        } finally {
            canvasSpy.mockRestore();
        }
    });

    it('user retries a painted edit then the mask is rasterised at the normalised dimensions', async () => {
        const { context, canvases, canvasSpy } = createCanvasStub();
        try {
            const prepared = await prepareRegionMask({
                width: 2000,
                height: 686,
                strokes: [{ size: 0.05, points: [{ x: 0.5, y: 0.5 }] }],
            });

            expect(prepared).toMatchObject({ width: 2000, height: 686 });
            expect(canvases.some((canvas) => canvas.width === 2000 && canvas.height === 686)).toBe(
                true
            );
            expect(context.arc).toHaveBeenCalledWith(1000, 343, expect.any(Number), 0, Math.PI * 2);
        } finally {
            canvasSpy.mockRestore();
        }
    });

    it('user retries a legacy mask only edit then the PNG mask is resampled to the attachment dimensions', async () => {
        const { context, canvasSpy } = createCanvasStub();
        const bitmapClose = vi.fn();
        const createBitmap = vi.fn(async () => ({
            width: 2016,
            height: 864,
            close: bitmapClose,
        }));
        vi.stubGlobal('createImageBitmap', createBitmap);
        try {
            const source = pngHeader(2016, 864);
            const prepared = await prepareRegionMask({
                width: 2000,
                height: 857,
                mask: source,
            });

            expect(prepared.width).toBe(2000);
            expect(prepared.height).toBe(857);
            expect(createBitmap).toHaveBeenCalledOnce();
            expect(context.drawImage).toHaveBeenCalledWith(
                expect.objectContaining({ width: 2016, height: 864 }),
                0,
                0,
                2000,
                857
            );
            expect(bitmapClose).toHaveBeenCalledOnce();
            const scaled = scaleRegionRect(
                { x: 0, y: 0, width: 2016, height: 864 },
                { width: 2016, height: 864 },
                { width: 2000, height: 857 }
            );
            expect(scaled).toEqual({ x: 0, y: 0, width: 2000, height: 857 });
        } finally {
            vi.unstubAllGlobals();
            canvasSpy.mockRestore();
        }
    });
});
