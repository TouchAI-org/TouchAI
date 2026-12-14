import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import ImagePreviewRegionEditor from '@/components/ui/image-preview/ImagePreviewRegionEditor.vue';
import { t } from '@/i18n';

function mockCanvasContext() {
    return {
        save: vi.fn(),
        restore: vi.fn(),
        beginPath: vi.fn(),
        ellipse: vi.fn(),
        arc: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        closePath: vi.fn(),
        stroke: vi.fn(),
        fill: vi.fn(),
        clearRect: vi.fn(),
        fillRect: vi.fn(),
        drawImage: vi.fn(),
        fillText: vi.fn(),
        setTransform: vi.fn(),
        measureText: vi.fn(() => ({ width: 48 })),
        getImageData: vi.fn(() => ({ data: new Uint8ClampedArray([0, 0, 0, 255]) })),
        lineCap: '',
        lineJoin: '',
        strokeStyle: '',
        fillStyle: '',
        lineWidth: 0,
        font: '',
        textBaseline: '',
        shadowColor: '',
        shadowBlur: 0,
        shadowOffsetY: 0,
        globalCompositeOperation: 'source-over',
    };
}

describe('given the in-place image preview region editor', () => {
    it('user draws circle, arrow, line, edits text twice, undoes and exports the annotated image', async () => {
        const ctx = mockCanvasContext();
        const getContextSpy = vi
            .spyOn(HTMLCanvasElement.prototype, 'getContext')
            .mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
        const toBlobSpy = vi
            .spyOn(HTMLCanvasElement.prototype, 'toBlob')
            .mockImplementation((cb) =>
                cb(new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' }))
            );

        try {
            const wrapper = mount(ImagePreviewRegionEditor, {
                props: {
                    src: 'data:image/png;base64,iVBORw0KGgo=',
                    name: 'sample.png',
                    width: 200,
                    height: 150,
                    initialStrokes: [{ size: 0.1, points: [{ x: 0.5, y: 0.5 }] }],
                },
                attachTo: document.body,
            });
            const img = wrapper.get('img').element as HTMLImageElement;
            Object.defineProperty(img, 'naturalWidth', { value: 200 });
            Object.defineProperty(img, 'naturalHeight', { value: 150 });
            const canvases = wrapper.findAll('canvas');
            for (const item of canvases) {
                Object.defineProperty(item.element, 'clientWidth', { value: 200 });
                Object.defineProperty(item.element, 'clientHeight', { value: 150 });
                item.element.getBoundingClientRect = () =>
                    ({ left: 0, top: 0, width: 200, height: 150 }) as DOMRect;
                item.element.setPointerCapture = vi.fn();
            }

            await wrapper.get('img').trigger('load');
            await nextTick();

            const vm = wrapper.vm as unknown as {
                chooseMode: (mode: 'replace' | 'remove' | 'expand' | 'annotate') => void;
                setAnnotationTool: (tool: 'circle' | 'arrow' | 'line' | 'text') => void;
                setAnnotationColor: (color: string) => void;
                undo: () => void;
                apply: () => Promise<void>;
                canApply: boolean;
                canUndo: boolean;
            };

            vm.chooseMode('annotate');
            await nextTick();
            const layer = canvases[1]!;

            const firePointer = (type: string, x: number, y: number) => {
                layer.element.dispatchEvent(
                    new PointerEvent(type, {
                        button: 0,
                        clientX: x,
                        clientY: y,
                        pointerId: 1,
                        bubbles: true,
                    })
                );
            };
            const drag = async (x1: number, y1: number, x2: number, y2: number) => {
                firePointer('pointerdown', x1, y1);
                firePointer('pointermove', x2, y2);
                firePointer('pointerup', x2, y2);
                await nextTick();
            };

            vm.setAnnotationTool('circle');
            await drag(20, 20, 80, 80);
            vm.setAnnotationTool('arrow');
            await drag(30, 30, 120, 90);
            vm.setAnnotationTool('line');
            await drag(10, 10, 90, 50);

            vm.setAnnotationTool('text');
            firePointer('pointerdown', 50, 60);
            await nextTick();
            const input = wrapper.get(`input[placeholder="${t('imageEdit.textPlaceholder')}"]`);
            await input.setValue('hello');
            await input.trigger('keydown.enter');
            await nextTick();

            // Clicking the placed text reopens it for editing.
            firePointer('pointerdown', 55, 65);
            await nextTick();
            const editInput = wrapper.get(`input[placeholder="${t('imageEdit.textPlaceholder')}"]`);
            expect((editInput.element as HTMLInputElement).value).toBe('hello');
            vm.setAnnotationColor('#ef4444');
            await editInput.setValue('updated');
            await editInput.trigger('keydown.enter');
            await nextTick();

            expect(vm.canUndo).toBe(true);
            vm.undo();
            expect(vm.canApply).toBe(true);

            await vm.apply();
            const applied = wrapper.emitted('apply');
            expect(applied).toBeTruthy();
            expect(applied?.[0]?.[0]).toMatchObject({ base: new Uint8Array([1, 2, 3, 4]) });

            wrapper.unmount();
        } finally {
            getContextSpy.mockRestore();
            toBlobSpy.mockRestore();
        }
    });
});
