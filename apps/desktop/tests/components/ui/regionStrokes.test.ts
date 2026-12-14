import { describe, expect, it, vi } from 'vitest';

import {
    drawRegionStrokes,
    rasterizeRegionMask,
    type RegionStroke,
} from '@/components/ui/image-generation/regionStrokes';

function createContextStub() {
    return {
        save: vi.fn(),
        restore: vi.fn(),
        beginPath: vi.fn(),
        arc: vi.fn(),
        fill: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        stroke: vi.fn(),
        fillRect: vi.fn(),
        drawImage: vi.fn(),
        lineCap: '',
        lineJoin: '',
        strokeStyle: '',
        fillStyle: '',
        lineWidth: 0,
        globalCompositeOperation: 'source-over',
    };
}

describe('given vector region strokes', () => {
    it('user renders empty or zero-sized strokes then skips drawing', () => {
        const ctx = createContextStub();
        drawRegionStrokes(ctx as unknown as CanvasRenderingContext2D, [], 100, 100, '#000');
        drawRegionStrokes(
            ctx as unknown as CanvasRenderingContext2D,
            [{ size: 0.1, points: [{ x: 0.5, y: 0.5 }] }],
            0,
            100,
            '#000'
        );
        expect(ctx.save).not.toHaveBeenCalled();
    });

    it('user renders paint, single-dot, empty-point and erase strokes then replays composite operations', () => {
        const ctx = createContextStub();
        const strokes: RegionStroke[] = [
            { size: 0.1, points: [] },
            { size: 0.1, points: [{ x: 0.25, y: 0.25 }] },
            {
                size: 0.08,
                points: [
                    { x: 0.1, y: 0.2 },
                    { x: 0.6, y: 0.7 },
                    { x: 0.8, y: 0.9 },
                ],
            },
            {
                size: 0.05,
                erase: true,
                points: [
                    { x: 0.5, y: 0.5 },
                    { x: 0.7, y: 0.5 },
                ],
            },
        ];

        drawRegionStrokes(ctx as unknown as CanvasRenderingContext2D, strokes, 200, 100, '#123456');

        expect(ctx.save).toHaveBeenCalledOnce();
        expect(ctx.restore).toHaveBeenCalledOnce();
        expect(ctx.arc).toHaveBeenCalledWith(50, 25, 5, 0, Math.PI * 2);
        expect(ctx.fill).toHaveBeenCalledOnce();
        expect(ctx.moveTo).toHaveBeenCalledWith(20, 20);
        expect(ctx.lineTo).toHaveBeenCalledWith(120, 70);
        expect(ctx.lineTo).toHaveBeenCalledWith(160, 90);
        expect(ctx.stroke).toHaveBeenCalledTimes(2);
        expect(ctx.globalCompositeOperation).toBe('destination-out');
    });

    it('user rasterizes vector strokes into a mask PNG then returns the encoded bytes', async () => {
        const ctx = createContextStub();
        const createElement = document.createElement.bind(document);
        const spy = vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
            if (tagName === 'canvas') {
                return {
                    width: 0,
                    height: 0,
                    getContext: () => ctx,
                    toBlob: (cb: (blob: Blob | null) => void) =>
                        cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })),
                } as unknown as HTMLCanvasElement;
            }
            return createElement(tagName);
        });
        try {
            const bytes = await rasterizeRegionMask(
                [{ size: 0.1, points: [{ x: 0.5, y: 0.5 }] }],
                64,
                64
            );
            expect(Array.from(bytes)).toEqual([137, 80, 78, 71]);
            expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 64, 64);
            expect(ctx.drawImage).toHaveBeenCalled();
        } finally {
            spy.mockRestore();
        }
    });
});
