import { config } from '@vue/test-utils';
import { flushPromises } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';

import { type SearchWindowApi, searchWindowApiKey } from '@/app/api/windows/presentation';
import { useSearchPanelDragging as useProductionPanel } from '@/views/SearchView/composables/useSearchPanelDragging';

const useSearchPanelDragging = (options: Parameters<typeof useProductionPanel>[0]) =>
    useProductionPanel(
        options,
        Reflect.get(config.global.provide, searchWindowApiKey) as SearchWindowApi
    );

const { startDraggingMock } = vi.hoisted(() => ({ startDraggingMock: vi.fn() }));
vi.mock('@tauri-apps/api/window', () => ({
    getCurrentWindow: () => ({ label: 'main', startDragging: startDraggingMock }),
}));
const { completedNativeDrag } = vi.hoisted(() => ({ completedNativeDrag: vi.fn() }));
vi.mock('@/platform/native', () => ({
    native: { window: { dragSearchWindow: completedNativeDrag } },
}));

const mouse = () => new MouseEvent('mousedown', { button: 0 });

describe('given a movable search window', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        startDraggingMock.mockResolvedValue(undefined);
        completedNativeDrag.mockResolvedValue(undefined);
    });

    it('user moves the panel when dragging while the native window stays stationary', async () => {
        const position = { left: 100, top: 200 };
        let reserved = false;
        const dragging = useSearchPanelDragging({
            maximized: ref(false),
            monitorHost: ref(true),
            beginPanelDrag: async () => {
                reserved = true;
                return true;
            },
            movePanelDrag: (x, y) => {
                position.left = 100 + x;
                position.top = 200 + y;
            },
            endPanelDrag: async () => {
                reserved = false;
            },
        });
        const operation = dragging.startDragging(
            new MouseEvent('mousedown', { button: 0, clientX: 10, clientY: 20 })
        );
        await flushPromises();
        expect(reserved).toBe(true);
        window.dispatchEvent(new MouseEvent('mouseup', { clientX: 80, clientY: 60 }));
        await operation;
        expect(position).toEqual({ left: 170, top: 240 });
        expect(reserved).toBe(false);
        expect(startDraggingMock).not.toHaveBeenCalled();
        expect(completedNativeDrag).not.toHaveBeenCalled();
        dragging.dispose();
    });

    it.each(['blur', 'Escape', 'dispose'])(
        'user releases the reserved desktop when %s cancels a panel drag',
        async (reason) => {
            let reserved = false;
            let cancelled = false;
            const dragging = useSearchPanelDragging({
                maximized: ref(false),
                monitorHost: ref(true),
                beginPanelDrag: async () => {
                    reserved = true;
                    return true;
                },
                endPanelDrag: async (value) => {
                    reserved = false;
                    cancelled = value;
                },
            });
            const operation = dragging.startDragging(mouse());
            await flushPromises();
            if (reason === 'dispose') dragging.dispose();
            else
                window.dispatchEvent(
                    reason === 'Escape'
                        ? new KeyboardEvent('keydown', { key: 'Escape' })
                        : new Event('blur')
                );
            await operation;
            expect(reserved).toBe(false);
            expect(cancelled).toBe(true);
            expect(dragging.cancelDragging()).toBe(false);
            dragging.dispose();
        }
    );

    it('user starts native dragging after the interrupted animation has settled', async () => {
        let finishPreparation!: (value: boolean) => void;
        const preparation = new Promise<boolean>((resolve) => {
            finishPreparation = resolve;
        });
        const dragging = useSearchPanelDragging({
            maximized: ref(false),
            prepareForNativeDrag: () => preparation,
        });
        const started = dragging.startDragging(mouse());
        expect(startDraggingMock).not.toHaveBeenCalled();
        finishPreparation(true);
        await started;
        expect(startDraggingMock).toHaveBeenCalledTimes(1);
    });

    it.each(['mouseup', 'blur'])(
        'user avoids a delayed native drag when %s interrupts preparation',
        async (reason) => {
            let finishPreparation!: (value: boolean) => void;
            const preparation = new Promise<boolean>((resolve) => {
                finishPreparation = resolve;
            });
            const dragging = useSearchPanelDragging({
                maximized: ref(false),
                prepareForNativeDrag: () => preparation,
            });
            const started = dragging.startDragging(mouse());
            window.dispatchEvent(new Event(reason));
            finishPreparation(true);
            await started;
            expect(startDraggingMock).not.toHaveBeenCalled();
            expect(dragging.cancelDragging()).toBe(false);
        }
    );

    it('user keeps the maximized window in place when attempting to drag', async () => {
        const dragging = useSearchPanelDragging({ maximized: ref(true) });
        await dragging.startDragging(mouse());
        expect(startDraggingMock).not.toHaveBeenCalled();
    });

    it('user can drag again after the native operation fails', async () => {
        const dragging = useSearchPanelDragging({ maximized: ref(false) });
        startDraggingMock.mockRejectedValueOnce(new Error('Drag failed'));
        await expect(dragging.startDragging(mouse())).rejects.toThrow('Drag failed');
        await dragging.startDragging(mouse());
        expect(startDraggingMock).toHaveBeenCalledTimes(2);
        expect(dragging.cancelDragging()).toBe(false);
    });

    it('user cannot start a pending drag after the view is disposed', async () => {
        let finishPreparation!: (value: boolean) => void;
        const preparation = new Promise<boolean>((resolve) => {
            finishPreparation = resolve;
        });
        const dragging = useSearchPanelDragging({
            maximized: ref(false),
            prepareForNativeDrag: () => preparation,
        });
        const started = dragging.startDragging(mouse());
        dragging.dispose();
        finishPreparation(true);
        await started;
        expect(startDraggingMock).not.toHaveBeenCalled();
    });

    it('user keeps edge recovery suspended until the native move loop has actually ended', async () => {
        let complete!: () => void;
        completedNativeDrag.mockReturnValueOnce(
            new Promise<void>((resolve) => {
                complete = resolve;
            })
        );
        const finishNativeDrag = vi.fn().mockResolvedValue(undefined);
        const dragging = useSearchPanelDragging({
            maximized: ref(false),
            monitorHost: ref(true),
            finishNativeDrag,
        });
        let finished = false;
        const operation = dragging.startDragging(mouse()).then(() => {
            finished = true;
        });
        await flushPromises();
        expect(finished).toBe(false);
        expect(finishNativeDrag).not.toHaveBeenCalled();
        complete();
        await operation;
        expect(finishNativeDrag).toHaveBeenCalledOnce();
    });
});
