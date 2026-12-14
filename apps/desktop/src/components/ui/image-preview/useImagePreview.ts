import { getCurrentInstance, inject, type InjectionKey, onScopeDispose, type Ref, ref } from 'vue';

import { log } from '@/app/api/diagnostics';
import { notify } from '@/app/api/windows/notifications';
import type { RegionRect } from '@/components/ui/image-generation/region';
import type { RegionStroke } from '@/components/ui/image-generation/regionStrokes';
import { useMotion } from '@/composables/useMotion';
import { t } from '@/i18n';

import { thumbnailSourceFromElement } from './thumbnailBounds';

export interface PreviewImage {
    actions?: {
        copy(): Promise<boolean>;
        save(): Promise<boolean>;
        reference?: () => void;
        /** Applies a painted region or baked annotation; the preview hosts the editor itself. */
        edit?: (
            region: {
                mask?: Uint8Array;
                base?: Uint8Array;
                strokes?: RegionStroke[];
                expand?: RegionRect;
            },
            instruction: string
        ) => void;
    };
    /** Existing vector selection strokes to restore when reopening the editor on a history reference. */
    initialStrokes?: RegionStroke[];
    focusTarget?: () => HTMLElement | undefined;
    src: string;
    name: string;
    /** Original file name when it differs from the localized display name. */
    fileName?: string;
    /** Original file size in bytes. */
    fileSize?: number;
    /** Original MIME type. */
    mediaType?: string;
    resolution?: string;
    element?: HTMLImageElement;
    width?: number;
    height?: number;
}

export interface ImagePreviewBoundary {
    element: Ref<HTMLElement | null>;
    previewSurface?: Ref<HTMLElement | null>;
    controlsTarget?: Ref<HTMLElement | null>;
    topInset?: Readonly<Ref<number>>;
    startDragging?: (event: MouseEvent) => Promise<void>;
    prepare: (trigger: HTMLElement) => Promise<void>;
    release: () => void;
}

export const imagePreviewBoundaryKey: InjectionKey<ImagePreviewBoundary> =
    Symbol('image-preview-boundary');

/** PhotoSwipe owns gestures, zoom, navigation and focus; the window owns its available space. */
export function useImagePreview() {
    const appContext = getCurrentInstance()?.appContext;
    const boundary = inject(imagePreviewBoundaryKey, null);
    const { transitions } = useMotion();
    const opening = ref(false);
    let disposed = false;
    let active: { destroy: () => void } | null = null;
    let reserved = false;
    let decoding: HTMLImageElement | null = null;

    function release() {
        if (boundary?.controlsTarget) boundary.controlsTarget.value = null;
        if (reserved) boundary?.release();
        reserved = false;
        active = null;
        opening.value = false;
    }

    async function open(
        images: PreviewImage[],
        index: number,
        trigger: HTMLElement,
        options: { edit?: boolean } = {}
    ) {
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
            const selected = images[index]!;
            const original = new Image();
            decoding = original;
            original.src = selected.src;
            const [{ createImagePreview }] = await Promise.all([
                import('./viewer'),
                original.decode(),
            ]);
            if (disposed) return;
            if (!original.naturalWidth || !original.naturalHeight)
                throw new Error('Image preview dimensions unavailable');
            const preparedImages = images.map((image, imageIndex) =>
                imageIndex === index
                    ? {
                          ...image,
                          width: original.naturalWidth,
                          height: original.naturalHeight,
                          resolution: `${original.naturalWidth} × ${original.naturalHeight}`,
                      }
                    : image
            );
            reserved = Boolean(boundary);
            await boundary?.prepare(trigger);
            if (disposed) {
                release();
                return;
            }
            const surface =
                (boundary?.previewSurface?.value?.isConnected
                    ? boundary.previewSurface.value
                    : null) ??
                (boundary?.element.value?.isConnected ? boundary.element.value : null) ??
                trigger.closest<HTMLElement>('[data-image-preview-surface]') ??
                document.querySelector<HTMLElement>('[data-image-preview-surface]');
            if (boundary && !surface) {
                release();
                return;
            }
            const originThumbnail = thumbnailSourceFromElement(images[index]?.element ?? trigger);
            const controlsTarget = boundary?.controlsTarget;
            active = createImagePreview({
                images: preparedImages,
                index,
                trigger,
                returnFocusTo,
                surface,
                topInset: boundary?.topInset?.value ?? 0,
                startDragging: boundary?.startDragging,
                initialEditing: options.edit,
                onControlsTarget: controlsTarget
                    ? (element) => {
                          controlsTarget.value = element;
                      }
                    : undefined,
                duration: transitions.value.slow.duration * 1000,
                easing: getComputedStyle(document.documentElement)
                    .getPropertyValue('--ease-smooth-out')
                    .trim(),
                originThumbnail,
                onClose: release,
                appContext,
            });
        } catch (error) {
            release();
            if (!disposed) {
                log.error('[ImagePreview] Failed to open viewer', error);
                notify({ title: 'TouchAI', body: t('imagePreview.loadError') });
            }
        } finally {
            decoding?.removeAttribute('src');
            decoding = null;
            opening.value = false;
        }
    }

    onScopeDispose(() => {
        disposed = true;
        decoding?.removeAttribute('src');
        // When hosted inside a window boundary (e.g. a virtualized conversation list),
        // resizing or maximizing the window can recycle the thumbnail row while the
        // preview is open; keep the active preview alive until the user closes it.
        if (!boundary) {
            active?.destroy();
            release();
        }
    });
    return { open, opening };
}
