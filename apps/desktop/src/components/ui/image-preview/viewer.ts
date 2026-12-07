import 'photoswipe/style.css';
import './style.css';

import PhotoSwipe from 'photoswipe';
import { h, render } from 'vue';

import AppIcon from '@/components/AppIcon.vue';
import type { AppIconName } from '@/components/appIconMap';
import { t } from '@/i18n';

import type { PreviewImage } from './useImagePreview';

export function createImagePreview(options: {
    images: PreviewImage[];
    index: number;
    trigger: HTMLElement;
    returnFocusTo: HTMLElement;
    surface: HTMLElement | null;
    duration: number;
    onClose: () => void;
}) {
    const { images, index, trigger, returnFocusTo, surface, duration, onClose } = options;
    const dataSource = images.map((image) => ({
        src: image.src,
        msrc: image.src,
        alt: image.name,
        element: image.element,
        width: image.element?.naturalWidth || 1600,
        height: image.element?.naturalHeight || 1000,
        thumbCropped: true,
    }));
    const viewer = new PhotoSwipe({
        dataSource,
        index,
        appendToEl: surface ?? undefined,
        mainClass: `touchai-image-preview${surface ? ' touchai-image-preview--bounded' : ''}`,
        getViewportSizeFn: surface
            ? () => ({ x: surface.clientWidth, y: surface.clientHeight })
            : undefined,
        showHideAnimationType: duration === 0 ? 'none' : 'zoom',
        showAnimationDuration: duration,
        hideAnimationDuration: duration,
        zoomAnimationDuration: duration,
        bgOpacity: 1,
        loop: false,
        counter: false,
        zoom: false,
        wheelToZoom: true,
        preload: [1, 1],
        padding: { top: 48, bottom: 48, left: 48, right: 48 },
        closeTitle: t('imagePreview.close'),
        arrowPrevTitle: t('imagePreview.previous'),
        arrowNextTitle: t('imagePreview.next'),
        errorMsg: t('imagePreview.loadError'),
        returnFocus: false,
        bgClickAction: 'close',
        imageClickAction: 'zoom',
    });

    viewer.on('uiElementCreate', ({ data }) => {
        if (data.name === 'preloader') data.appendTo = 'wrapper';
    });
    const iconHosts: HTMLElement[] = [];
    viewer.addFilter('uiElement', (element, data) => {
        const icons: Record<string, AppIconName> = {
            close: 'x',
            arrowPrev: 'arrow-left',
            arrowNext: 'arrow-right',
        };
        const name = icons[data.name ?? ''];
        if (!name) return element;
        // PhotoSwipe uses its localized title for the accessible name as well.
        element.removeAttribute('title');
        element.replaceChildren();
        render(h(AppIcon, { name, 'aria-hidden': true }), element);
        iconHosts.push(element);
        return element;
    });

    const syncOffset = () => {
        if (!surface) return;
        const rect = surface.getBoundingClientRect();
        viewer.offset.x = rect.left + window.scrollX;
        viewer.offset.y = rect.top + window.scrollY;
    };
    viewer.on('updateScrollOffset', syncOffset);
    viewer.addFilter('thumbBounds', (bounds) => {
        if (!bounds) {
            const thumbnail = (
                images[viewer.currIndex]?.element ?? trigger
            ).getBoundingClientRect();
            bounds = { x: thumbnail.left, y: thumbnail.top, w: thumbnail.width };
        }
        if (!surface) return bounds;
        const rect = surface.getBoundingClientRect();
        return { ...bounds, x: bounds.x - rect.left, y: bounds.y - rect.top };
    });
    // Offscreen thumbnails may not have decoded yet. Use the dimensions of the
    // image PhotoSwipe already loaded, without fetching the whole gallery up front.
    viewer.on('loadComplete', ({ content, slide, isError }) => {
        const image = content.element;
        if (isError || !(image instanceof HTMLImageElement) || !image.naturalWidth) return;
        if (content.width === image.naturalWidth && content.height === image.naturalHeight) return;
        content.width = slide.width = image.naturalWidth;
        content.height = slide.height = image.naturalHeight;
        Object.assign(dataSource[slide.index]!, {
            width: image.naturalWidth,
            height: image.naturalHeight,
        });
        slide.resize();
    });
    const observer = surface
        ? new ResizeObserver(() => {
              viewer.updateSize(true);
              syncOffset();
          })
        : null;
    viewer.on('destroy', () => {
        observer?.disconnect();
        iconHosts.forEach((element) => render(null, element));
        onClose();
        if (returnFocusTo.isConnected) returnFocusTo.focus({ preventScroll: true });
    });
    viewer.on('afterInit', () => {
        syncOffset();
        viewer.element?.setAttribute('aria-label', t('imagePreview.title'));
        viewer.element?.setAttribute('data-local-keyboard', '');
        if (surface) observer?.observe(surface);
    });
    viewer.init();
    return viewer;
}
