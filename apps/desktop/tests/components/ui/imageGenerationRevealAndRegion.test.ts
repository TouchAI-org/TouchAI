import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';

import DitherField from '@/components/ui/image-generation/DitherField.vue';
import { createImageEffectProfile } from '@/components/ui/image-generation/effects';
import ImageRevealCanvas from '@/components/ui/image-generation/ImageRevealCanvas.vue';
import { createRegionEdit, expandedImageBounds } from '@/components/ui/image-generation/region';

function createCanvas2dStub() {
    return {
        canvas: {
            width: 100,
            height: 80,
            toBlob: (cb: (blob: Blob | null) => void) =>
                cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })),
        },
        drawImage: vi.fn(),
        getImageData: vi.fn((_x: number, _y: number, width: number, height: number) => ({
            data: new Uint8ClampedArray(Math.max(1, width * height * 4)).fill(200),
            width,
            height,
        })),
        putImageData: vi.fn(),
        createImageData: vi.fn((width: number, height: number) => ({
            data: new Uint8ClampedArray(Math.max(1, width * height * 4)),
            width,
            height,
        })),
        fillRect: vi.fn(),
        clearRect: vi.fn(),
        save: vi.fn(),
        restore: vi.fn(),
        beginPath: vi.fn(),
        arc: vi.fn(),
        fill: vi.fn(),
        scale: vi.fn(),
        setTransform: vi.fn(),
        fillStyle: '',
        globalCompositeOperation: 'source-over',
    };
}
describe('given image generation canvas effects and region export', () => {
    it('user finishes an image reveal animation then emits settled and cleans up', async () => {
        const ctx = createCanvas2dStub();
        const getContextSpy = vi
            .spyOn(HTMLCanvasElement.prototype, 'getContext')
            .mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
        let rafCallback: FrameRequestCallback | null = null;
        const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
            rafCallback = cb;
            return 1;
        });
        const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
        const nowSpy = vi.spyOn(performance, 'now').mockReturnValue(0);
        const rectSpy = vi
            .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
            .mockReturnValue({ left: 0, top: 0, width: 120, height: 120 } as DOMRect);
        const originalDecode = Object.getOwnPropertyDescriptor(
            HTMLImageElement.prototype,
            'decode'
        );
        Object.defineProperty(HTMLImageElement.prototype, 'decode', {
            configurable: true,
            value: vi.fn().mockResolvedValue(undefined),
        });
        const originalImageData = globalThis.ImageData;
        if (typeof globalThis.ImageData === 'undefined') {
            globalThis.ImageData = class {
                data: Uint8ClampedArray;
                width: number;
                height: number;
                constructor(width: number, height: number) {
                    this.width = width;
                    this.height = height;
                    this.data = new Uint8ClampedArray(width * height * 4);
                }
            } as unknown as typeof ImageData;
        }
        const natWidthSpy = vi
            .spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get')
            .mockReturnValue(120);
        const natHeightSpy = vi
            .spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get')
            .mockReturnValue(120);
        const completeSpy = vi
            .spyOn(HTMLImageElement.prototype, 'complete', 'get')
            .mockReturnValue(true);
        try {
            const settled = vi.fn();
            const Host = defineComponent({
                setup() {
                    return () =>
                        h('div', { 'data-image-generation-canvas': '' }, [
                            h('img', { src: 'data:image/png;base64,iVBORw0KGgo=' }),
                            h(ImageRevealCanvas, {
                                profile: createImageEffectProfile(931),
                                onSettled: settled,
                            }),
                        ]);
                },
            });
            const wrapper = mount(Host, { attachTo: document.body });
            await vi.waitFor(() => expect(rafCallback).not.toBeNull());
            const step = rafCallback!;
            step(100);
            step(400);
            step(5000);
            expect(settled).toHaveBeenCalled();
            wrapper.unmount();
        } finally {
            rectSpy.mockRestore();
            if (originalDecode) {
                Object.defineProperty(HTMLImageElement.prototype, 'decode', originalDecode);
            } else {
                Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
            }
            globalThis.ImageData = originalImageData;
            natWidthSpy.mockRestore();
            natHeightSpy.mockRestore();
            completeSpy.mockRestore();
            getContextSpy.mockRestore();
            rafSpy.mockRestore();
            cancelSpy.mockRestore();
            nowSpy.mockRestore();
        }
    });
    it('user interacts with the dither loading field then renders frames and pauses cleanly', async () => {
        const ctx = createCanvas2dStub();
        const getContextSpy = vi
            .spyOn(HTMLCanvasElement.prototype, 'getContext')
            .mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
        let rafCallback: FrameRequestCallback | null = null;
        const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
            rafCallback = cb;
            return 1;
        });
        const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
        try {
            const wrapper = mount(DitherField, {
                props: { interactive: true, paused: false, profile: createImageEffectProfile(931) },
                attachTo: document.body,
            });
            const canvas = wrapper.get('canvas').element as HTMLCanvasElement;
            Object.defineProperty(canvas, 'clientWidth', { value: 160 });
            Object.defineProperty(canvas, 'clientHeight', { value: 120 });
            canvas.getBoundingClientRect = () =>
                ({ left: 0, top: 0, width: 160, height: 120 }) as DOMRect;
            canvas.dispatchEvent(
                new PointerEvent('pointermove', { clientX: 80, clientY: 60, bubbles: true })
            );
            canvas.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true }));
            if (rafCallback) {
                (rafCallback as FrameRequestCallback)(16);
                (rafCallback as FrameRequestCallback)(64);
            }
            await wrapper.setProps({ paused: true });
            wrapper.unmount();
        } finally {
            getContextSpy.mockRestore();
            rafSpy.mockRestore();
            cancelSpy.mockRestore();
        }
    });
    it('user sees the dither grid centered inside the image box', async () => {
        const ctx = createCanvas2dStub();
        const getContextSpy = vi
            .spyOn(HTMLCanvasElement.prototype, 'getContext')
            .mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
        const rectSpy = vi
            .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
            .mockReturnValue({ left: 0, top: 0, width: 160, height: 120 } as DOMRect);
        const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
        const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
        try {
            const wrapper = mount(DitherField, {
                props: {
                    interactive: false,
                    paused: true,
                    profile: {
                        ...createImageEffectProfile(731),
                        pattern: 'static-grain',
                        pitch: 17.5,
                        dotSize: 0.145,
                    },
                },
                attachTo: document.body,
            });
            await vi.waitFor(() => expect(ctx.arc.mock.calls.length).toBeGreaterThan(0));
            const centers = ctx.arc.mock.calls.map(([x, y]) => [Number(x), Number(y)] as const);
            expect(centers.length).toBeGreaterThan(0);
            const xs = centers.map(([x]) => x);
            const ys = centers.map(([, y]) => y);
            const minX = Math.min(...xs);
            const maxX = Math.max(...xs);
            const minY = Math.min(...ys);
            const maxY = Math.max(...ys);

            expect(minX).toBeGreaterThanOrEqual(0);
            expect(maxX).toBeLessThanOrEqual(160);
            expect(minY).toBeGreaterThanOrEqual(0);
            expect(maxY).toBeLessThanOrEqual(120);
            expect(Math.abs(minX + maxX - 160)).toBeLessThan(0.001);
            expect(Math.abs(minY + maxY - 120)).toBeLessThan(0.001);
            wrapper.unmount();
        } finally {
            rectSpy.mockRestore();
            getContextSpy.mockRestore();
            rafSpy.mockRestore();
            cancelSpy.mockRestore();
        }
    });
    it('user exports a painted mask and an extended base from createRegionEdit', async () => {
        const ctx = createCanvas2dStub();
        const getContextSpy = vi
            .spyOn(HTMLCanvasElement.prototype, 'getContext')
            .mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
        const toBlobSpy = vi
            .spyOn(HTMLCanvasElement.prototype, 'toBlob')
            .mockImplementation((cb) =>
                cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }))
            );
        try {
            const img = document.createElement('img');
            Object.defineProperty(img, 'naturalWidth', { value: 100 });
            Object.defineProperty(img, 'naturalHeight', { value: 80 });
            const paint = document.createElement('canvas');
            paint.width = 100;
            paint.height = 80;
            const painted = await createRegionEdit(img, paint, {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            });
            expect(painted.mask.byteLength).toBe(4);
            expect(painted.base).toBeUndefined();
            const expanded = await createRegionEdit(img, paint, {
                left: 20,
                top: 0,
                right: 0,
                bottom: 10,
            });
            expect(expanded.mask.byteLength).toBe(4);
            expect(expanded.base?.byteLength).toBe(4);
            expect(expanded.expand).toEqual({ x: 20, y: 0, width: 100, height: 80 });
            expect(
                expandedImageBounds(100, 80, { left: 20, top: 0, right: 0, bottom: 10 })
            ).toEqual({ x: 20, y: 0, width: 120, height: 90 });
        } finally {
            getContextSpy.mockRestore();
            toBlobSpy.mockRestore();
        }
    });
});
