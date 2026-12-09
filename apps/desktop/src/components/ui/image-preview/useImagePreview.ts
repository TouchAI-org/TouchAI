import { inject, type InjectionKey, onScopeDispose, type Ref, ref } from 'vue';

import { log } from '@/app/api/diagnostics';
import { notify } from '@/app/api/windows/notifications';
import { useMotion } from '@/composables/useMotion';
import { t } from '@/i18n';

export interface PreviewImage {
    src: string;
    name: string;
    element?: HTMLImageElement;
}

export interface ImagePreviewBoundary {
    element: Ref<HTMLElement | null>;
    prepare: (trigger: HTMLElement) => Promise<void>;
    release: () => void;
}

export const imagePreviewBoundaryKey: InjectionKey<ImagePreviewBoundary> =
    Symbol('image-preview-boundary');

/** PhotoSwipe owns gestures, zoom, navigation and focus; the window owns its available space. */
export function useImagePreview() {
    const boundary = inject(imagePreviewBoundaryKey, null);
    const { transitions } = useMotion();
    const opening = ref(false);
    let disposed = false;
    let active: { destroy: () => void } | null = null;
    let reserved = false;

    function release() {
        if (reserved) boundary?.release();
        reserved = false;
        active = null;
        opening.value = false;
    }

    async function open(images: PreviewImage[], index: number, trigger: HTMLElement) {
        if (opening.value || active || !images[index]?.src || disposed) return;
        opening.value = true;
        // Composer thumbnail presses retain the editor's selection. Return to
        // that editor; keyboard-opened thumbnails retain their own focus instead.
        const returnFocusTo =
            document.activeElement instanceof HTMLElement &&
            document.activeElement !== document.body
                ? document.activeElement
                : trigger;
        try {
            const { createImagePreview } = await import('./viewer');
            if (disposed) return;
            reserved = Boolean(boundary);
            await boundary?.prepare(trigger);
            if (disposed) {
                release();
                return;
            }
            const surface =
                boundary?.element.value ??
                trigger.closest<HTMLElement>('[data-image-preview-surface]');
            active = createImagePreview({
                images,
                index,
                trigger,
                returnFocusTo,
                surface,
                duration: transitions.value.fast.duration * 1000,
                onClose: release,
            });
        } catch (error) {
            log.error('[ImagePreview] Failed to open viewer', error);
            release();
            if (!disposed) notify({ title: 'TouchAI', body: t('imagePreview.loadError') });
        } finally {
            opening.value = false;
        }
    }

    onScopeDispose(() => {
        disposed = true;
        active?.destroy();
        release();
    });
    return { open, opening };
}
