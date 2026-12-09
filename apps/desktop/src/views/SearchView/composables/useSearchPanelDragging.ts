import type { Ref } from 'vue';

import { type SearchWindowApi, useSearchWindowApi } from '@/app/api/windows/presentation';

interface UseSearchPanelDraggingOptions {
    maximized: Readonly<Ref<boolean>>;
    monitorHost?: Readonly<Ref<boolean>>;
    prepareForNativeDrag?: () => Promise<boolean>;
    finishNativeDrag?: () => Promise<void>;
    beginPanelDrag?: () => Promise<boolean>;
    movePanelDrag?: (deltaX: number, deltaY: number) => void;
    endPanelDrag?: (cancelled: boolean) => Promise<void>;
}

/** Windows moves the panel within its stable host; other platforms keep native dragging. */
export function useSearchPanelDragging(
    options: UseSearchPanelDraggingOptions,
    searchWindow: SearchWindowApi = useSearchWindowApi()
) {
    let cancelPendingDrag: (() => void) | null = null;
    let pointerId: number | null = null;
    const rememberPointer = (event: PointerEvent) => {
        if (event.button === 0) pointerId = event.pointerId;
    };
    const forgetPointer = () => {
        pointerId = null;
    };
    window.addEventListener('pointerdown', rememberPointer, true);
    window.addEventListener('pointerup', forgetPointer, true);
    window.addEventListener('pointercancel', forgetPointer, true);
    window.addEventListener('blur', forgetPointer, true);

    async function dragPanel(event: MouseEvent) {
        const captureId = pointerId;
        const captureTarget = document.documentElement;
        const start = { x: event.clientX, y: event.clientY };
        let point = start;
        let cancelled = false;
        let prepared = false;
        let finished = false;
        let frame: number | null = null;
        let finish!: () => void;
        const completion = new Promise<void>((resolve) => {
            finish = resolve;
        });
        const apply = () => {
            frame = null;
            if (prepared && !cancelled)
                options.movePanelDrag?.(point.x - start.x, point.y - start.y);
        };
        const stop = (cancel: boolean) => {
            if (finished) return;
            finished = true;
            cancelled = cancel;
            finish();
        };
        const move = (next: MouseEvent) => {
            point = { x: next.clientX, y: next.clientY };
            if (frame === null) frame = requestAnimationFrame(apply);
        };
        const up = (next: MouseEvent) => {
            move(next);
            stop(false);
        };
        const cancel = () => stop(true);
        const key = (next: KeyboardEvent) => {
            if (next.key !== 'Escape') return;
            next.preventDefault();
            next.stopImmediatePropagation();
            cancel();
        };
        cancelPendingDrag = cancel;
        window.addEventListener('mousemove', move, true);
        window.addEventListener('mouseup', up, true);
        window.addEventListener('blur', cancel, true);
        window.addEventListener('keydown', key, true);
        captureTarget.addEventListener('lostpointercapture', cancel);
        event.preventDefault();
        try {
            if (captureId !== null) captureTarget.setPointerCapture(captureId);
            prepared = (await options.beginPanelDrag?.()) ?? false;
            if (!prepared) stop(true);
            await completion;
            if (frame !== null) cancelAnimationFrame(frame);
            apply();
        } catch (error) {
            cancelled = true;
            throw error;
        } finally {
            if (frame !== null) cancelAnimationFrame(frame);
            window.removeEventListener('mousemove', move, true);
            window.removeEventListener('mouseup', up, true);
            window.removeEventListener('blur', cancel, true);
            window.removeEventListener('keydown', key, true);
            captureTarget.removeEventListener('lostpointercapture', cancel);
            if (captureId !== null && captureTarget.hasPointerCapture(captureId))
                captureTarget.releasePointerCapture(captureId);
            try {
                await options.endPanelDrag?.(cancelled);
            } finally {
                cancelPendingDrag = null;
            }
        }
    }

    async function startDragging(event: MouseEvent): Promise<void> {
        if (event.button !== 0 || options.maximized.value || cancelPendingDrag) return;
        if (options.monitorHost?.value && options.beginPanelDrag) return dragPanel(event);
        let cancelled = false;
        const cancel = () => {
            cancelled = true;
        };
        cancelPendingDrag = cancel;
        window.addEventListener('mouseup', cancel, true);
        window.addEventListener('blur', cancel, true);
        try {
            const prepared = (await options.prepareForNativeDrag?.()) ?? true;
            if (prepared && !cancelled && !options.maximized.value) {
                if (options.monitorHost?.value) await searchWindow.dragSearchWindow();
                else await searchWindow.startDragging();
            }
        } finally {
            window.removeEventListener('mouseup', cancel, true);
            window.removeEventListener('blur', cancel, true);
            cancelPendingDrag = null;
            await options.finishNativeDrag?.();
        }
    }

    function cancelDragging() {
        if (!cancelPendingDrag) return false;
        cancelPendingDrag();
        return true;
    }

    function dispose() {
        cancelDragging();
        window.removeEventListener('pointerdown', rememberPointer, true);
        window.removeEventListener('pointerup', forgetPointer, true);
        window.removeEventListener('pointercancel', forgetPointer, true);
        window.removeEventListener('blur', forgetPointer, true);
    }

    return {
        startDragging,
        cancelDragging,
        dispose,
    };
}
