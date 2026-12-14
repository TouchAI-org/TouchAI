import 'photoswipe/style.css';
import './style.css';

import PhotoSwipe from 'photoswipe';
import { type AppContext, h, nextTick, render } from 'vue';

import AppIcon from '@/components/AppIcon.vue';
import type { AppIconName } from '@/components/appIconMap';
import ContextMenu from '@/components/ContextMenu.vue';
import type { RegionRect } from '@/components/ui/image-generation/region';
import type { RegionStroke } from '@/components/ui/image-generation/regionStrokes';
import { t } from '@/i18n';

import ImagePreviewToolbar from './ImagePreviewToolbar.vue';
import {
    croppedThumbnailBounds,
    type ThumbnailSourceBounds,
    thumbnailSourceFromElement,
} from './thumbnailBounds';
import type { PreviewImage } from './useImagePreview';

const originalMenuId = 'image-original';

export function createImagePreview(options: {
    images: PreviewImage[];
    index: number;
    trigger: HTMLElement;
    returnFocusTo: HTMLElement;
    surface: HTMLElement | null;
    topInset?: number;
    startDragging?: (event: MouseEvent) => Promise<void>;
    duration: number;
    easing?: string;
    originThumbnail?: ThumbnailSourceBounds;
    onControlsTarget?: (element: HTMLElement | null) => void;
    /** Open straight into region editing, from an image action outside the preview. */
    initialEditing?: boolean;
    onClose: () => void;
    appContext?: AppContext;
}) {
    const {
        images,
        index,
        trigger,
        returnFocusTo,
        surface,
        topInset = 0,
        duration,
        easing,
        originThumbnail,
        onClose,
    } = options;
    const dataSource = images.map((image) => ({
        src: image.src,
        msrc: image.element?.currentSrc || image.element?.src || image.src,
        alt: image.name,
        element: image.element,
        width: image.width || image.element?.naturalWidth || 1600,
        height: image.height || image.element?.naturalHeight || 1000,
        thumbCropped: true,
    }));
    const viewer = new PhotoSwipe({
        dataSource,
        index,
        appendToEl: surface ?? undefined,
        mainClass: `touchai-image-preview${surface ? ' touchai-image-preview--bounded' : ''}${
            topInset ? ' touchai-image-preview--toolbar-offset' : ''
        }${topInset && options.onControlsTarget ? ' touchai-image-preview--shared-toolbar' : ''}`,
        getViewportSizeFn: surface
            ? () => ({ x: surface.clientWidth, y: surface.clientHeight })
            : undefined,
        showHideAnimationType: duration === 0 ? 'none' : originThumbnail ? 'zoom' : 'fade',
        showAnimationDuration: duration,
        hideAnimationDuration: duration,
        zoomAnimationDuration: duration,
        ...(easing ? { easing } : {}),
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
    if (options.onControlsTarget) {
        viewer.on('uiRegister', () => {
            viewer.ui?.registerElement({
                name: 'window-controls',
                order: 10,
                onInit: (element) => {
                    // Keep window control taps (maximize/pin) from reaching PhotoSwipe's bgClickAction.
                    const stop = (event: Event) => event.stopPropagation();
                    element.addEventListener('pointerdown', stop);
                    element.addEventListener('pointerup', stop);
                    options.onControlsTarget?.(element);
                },
            });
        });
    }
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
        if (data.name === 'arrowPrev' || data.name === 'arrowNext') {
            const direction = data.name === 'arrowPrev' ? -1 : 1;
            element.onclick = () => navigate(direction);
        }
        return element;
    });

    const syncOffset = () => {
        if (!surface) return;
        const rect = surface.getBoundingClientRect();
        viewer.offset.x = rect.left + window.scrollX;
        viewer.offset.y = rect.top + window.scrollY;
    };
    let recenterFrame = 0;
    let hasOpened = false;
    let cancelled = false;
    let resizePending = false;
    let editing = false;
    let editorReady = false;
    let pendingInitialEdit = Boolean(options.initialEditing);
    let cornerAnimation: Animation | undefined;
    let stopCornerSync: (() => void) | undefined;

    function navigate(direction: -1 | 1) {
        if (cancelled || viewer.isDestroying || !viewer.opener.isOpen) return;
        viewer.mainScroll.moveIndexBy(direction, duration > 0);
    }

    function clearCornerAnimation() {
        stopCornerSync?.();
        stopCornerSync = undefined;
        cornerAnimation?.cancel();
        cornerAnimation = undefined;
        viewer.container?.style.removeProperty('clip-path');
    }

    function thumbnailClip(source: ThumbnailSourceBounds) {
        return `inset(${viewer.viewportSize.y - source.height}px 0px 0px ${
            viewer.viewportSize.x - source.width
        }px round ${source.borderRadius ?? '0px'})`;
    }

    function animateCorners(opening: boolean) {
        const source = currentThumbnailSource();
        const slide = viewer.currSlide;
        const container = viewer.container;
        const root = viewer.element;
        const milliseconds = root
            ? Number.parseFloat(
                  getComputedStyle(root).getPropertyValue('--pswp-transition-duration')
              )
            : 0;
        if (
            !source ||
            !slide ||
            !container ||
            !root ||
            viewer.options.showHideAnimationType !== 'zoom' ||
            !(milliseconds > 50)
        ) {
            clearCornerAnimation();
            return;
        }
        const scale = opening
            ? 1
            : slide.currZoomLevel / (slide.currentResolution || slide.zoomLevels.initial);
        const x = opening ? slide.bounds.center.x : slide.pan.x;
        const y = opening ? slide.bounds.center.y : slide.pan.y;
        const width = slide.content.displayedImageWidth * scale;
        const height = slide.content.displayedImageHeight * scale;
        const full = `inset(${y}px ${viewer.viewportSize.x - x - width}px ${
            viewer.viewportSize.y - y - height
        }px ${x}px round 0px)`;
        const thumbnail = thumbnailClip(source);
        const from = opening ? thumbnail : full;
        const to = opening ? full : thumbnail;
        clearCornerAnimation();
        container.style.clipPath = from;
        function synchronize(event: TransitionEvent) {
            const target = event.target;
            if (
                event.propertyName !== 'transform' ||
                target !== container ||
                !(target instanceof HTMLElement)
            )
                return;
            stopCornerSync?.();
            stopCornerSync = undefined;
            const transition = target
                .getAnimations()
                .find(
                    (animation) =>
                        'transitionProperty' in animation &&
                        animation.transitionProperty === event.propertyName
                );
            cornerAnimation = container!.animate([{ clipPath: from }, { clipPath: to }], {
                duration: milliseconds,
                easing: viewer.options.easing,
                fill: 'both',
            });
            if (typeof transition?.startTime === 'number')
                cornerAnimation.startTime = transition.startTime;
        }
        root.addEventListener('transitionrun', synchronize);
        stopCornerSync = () => root.removeEventListener('transitionrun', synchronize);
    }

    viewer.on('afterSetContent', ({ slide }) => {
        if (
            slide.isFirstSlide &&
            originThumbnail &&
            viewer.options.showHideAnimationType === 'zoom'
        )
            viewer.container?.style.setProperty('clip-path', thumbnailClip(originThumbnail));
        if (editing) {
            applyEditingVisibility();
            renderToolbar();
        }
    });
    viewer.on('openingAnimationStart', () => animateCorners(true));
    viewer.on('closingAnimationStart', () => animateCorners(false));
    const recenter = () => {
        if (cancelled || viewer.isDestroying) return;
        if (!hasOpened) {
            resizePending = true;
            syncOffset();
            return;
        }
        window.cancelAnimationFrame(recenterFrame);
        recenterFrame = window.requestAnimationFrame(() => {
            if (cancelled || viewer.isDestroying) return;
            viewer.updateSize(true);
            syncOffset();
        });
    };
    let menu: { host: HTMLElement; returnFocusTo: HTMLElement } | undefined;
    function closeMenu(restoreFocus = false) {
        if (!menu) return;
        const { host, returnFocusTo } = menu;
        menu = undefined;
        render(null, host);
        host.remove();
        if (!restoreFocus) return;
        const target =
            returnFocusTo.isConnected && !returnFocusTo.matches(':disabled')
                ? returnFocusTo
                : viewer.element;
        target?.focus({ preventScroll: true });
    }
    function handleSurfaceKeyDown(event: KeyboardEvent) {
        if (
            event.key !== 'Escape' ||
            editing ||
            event.defaultPrevented ||
            menu ||
            cancelled ||
            viewer.isDestroying
        )
            return;
        event.preventDefault();
        // Deferred while the opening animation runs, so Escape always lands.
        closeWithAction(() => {});
    }
    function showMenu(event: MouseEvent | KeyboardEvent) {
        const dialog = viewer.element;
        const actions = images[viewer.currIndex]?.actions;
        if (!dialog || !actions || cancelled || viewer.isDestroying) return;
        const pointer = event instanceof MouseEvent;
        if (
            pointer &&
            !(
                event.target instanceof HTMLImageElement &&
                viewer.currSlide?.container.contains(event.target)
            )
        )
            return;
        event.preventDefault();
        event.stopPropagation();
        if (menu) return;

        const focused = document.activeElement;
        const rect = dialog.getBoundingClientRect();
        const host = document.createElement('div');
        dialog.append(host);
        menu = {
            host,
            returnFocusTo:
                focused instanceof HTMLElement && dialog.contains(focused) ? focused : dialog,
        };
        const popup = h(ContextMenu, {
            menuId: originalMenuId,
            x: pointer ? event.clientX - rect.left : rect.width / 2,
            y: pointer ? event.clientY - rect.top : rect.height / 2,
            items: [
                { key: 'copy', label: t('imageEdit.copy'), icon: 'copy' },
                { key: 'save', label: t('imageEdit.export'), icon: 'download' },
            ],
            boundary: dialog,
            portalTarget: dialog,
            onSelect: (key: string) => {
                if (key === 'copy') void actions.copy();
                else if (key === 'save') void actions.save();
            },
            onClose: () => closeMenu(true),
        });
        if (options.appContext) popup.appContext = options.appContext;
        render(popup, host);
        if (!pointer) {
            // The menu mounts after the key that opened it, so Reka may miss keyboard entry.
            void nextTick(() => {
                if (menu?.host !== host) return;
                dialog
                    .querySelector<HTMLElement>(
                        `[data-context-menu-id="${originalMenuId}"] [role="menuitem"]`
                    )
                    ?.focus({ preventScroll: true });
            });
        }
    }
    viewer.on('keydown', (event) => {
        const key = event.originalEvent;
        if (editing) {
            // Let inline text annotation inputs own their own keys (including Escape).
            if (
                key.target instanceof HTMLInputElement ||
                key.target instanceof HTMLTextAreaElement
            ) {
                event.preventDefault();
                return;
            }
            // The painting surface owns the keys; Escape returns to the image actions.
            if (key.key === 'Escape') setEditing(false);
            event.preventDefault();
            return;
        }
        if (
            !key.isComposing &&
            key.keyCode !== 229 &&
            (key.key === 'ContextMenu' || (key.shiftKey && key.key === 'F10')) &&
            key.target instanceof Node &&
            viewer.element?.contains(key.target)
        ) {
            showMenu(key);
        }
        // Reka handles Escape on window, after PhotoSwipe sees this event on document.
        if (menu || key.defaultPrevented || key.isComposing || key.keyCode === 229) {
            event.preventDefault();
            return;
        }
        if (
            viewer.options.arrowKeys &&
            images.length > 1 &&
            !key.altKey &&
            !key.ctrlKey &&
            !key.metaKey &&
            !key.shiftKey &&
            (key.key === 'ArrowLeft' || key.key === 'ArrowRight')
        ) {
            key.preventDefault();
            event.preventDefault();
            navigate(key.key === 'ArrowLeft' ? -1 : 1);
        }
    });
    viewer.on('change', () => {
        closeMenu(true);
        if (hasOpened) hideThumbnail();
        renderToolbar();
    });
    viewer.on('close', () => {
        closeMenu();
        // Hand the image back to PhotoSwipe before the closing zoom/fade starts so
        // the picture animates out together with the backdrop instead of lingering.
        if (editing) {
            editing = false;
            editorReady = false;
            viewer.element?.classList.remove('touchai-image-preview--editing');
            applyEditingVisibility();
            renderToolbar();
        }
        if (
            !cancelled &&
            viewer.options.showHideAnimationType !== 'none' &&
            (!currentThumbnailSource() || viewer.mainScroll.isShifted())
        )
            viewer.options.showHideAnimationType = 'fade';
    });
    viewer.on('updateScrollOffset', syncOffset);
    viewer.on('openingAnimationStart', hideThumbnail);
    viewer.on('openingAnimationEnd', () => {
        clearCornerAnimation();
        if (cancelled) {
            queueMicrotask(() => viewer.destroy());
            return;
        }
        hasOpened = true;
        if (pendingInitialEdit) {
            pendingInitialEdit = false;
            setEditing(true);
        } else if (editing) {
            applyEditingVisibility();
        }
        if (resizePending) recenter();
        const action = actionAfterOpen;
        actionAfterOpen = undefined;
        if (action) closeWithAction(action);
    });
    function currentThumbnailElement() {
        const selected = images[viewer.currIndex];
        return selected?.focusTarget
            ? selected.focusTarget()
            : (selected?.element ?? (viewer.currIndex === index ? trigger : undefined));
    }
    function currentThumbnailSource() {
        if (!hasOpened) return originThumbnail;
        const currentThumbnail = currentThumbnailElement();
        return currentThumbnail?.isConnected
            ? thumbnailSourceFromElement(currentThumbnail)
            : undefined;
    }
    let hiddenThumbnail: { image: HTMLImageElement; visibility: string } | undefined;
    function restoreThumbnail() {
        if (!hiddenThumbnail) return;
        hiddenThumbnail.image.style.visibility = hiddenThumbnail.visibility;
        hiddenThumbnail = undefined;
    }
    function hideThumbnail() {
        restoreThumbnail();
        const thumbnail = currentThumbnailElement();
        const image =
            thumbnail instanceof HTMLImageElement ? thumbnail : thumbnail?.querySelector('img');
        if (!image?.isConnected) return;
        hiddenThumbnail = { image, visibility: image.style.visibility };
        image.style.visibility = 'hidden';
    }
    viewer.addFilter('thumbBounds', (bounds) => {
        const source = currentThumbnailSource();
        return source
            ? croppedThumbnailBounds(source, surface?.getBoundingClientRect())
            : (bounds ?? { x: 0, y: 0, w: 0 });
    });
    // Offscreen thumbnails may not have decoded yet. Use the dimensions of the
    // image PhotoSwipe already loaded, without fetching the whole gallery up front.
    viewer.on('loadComplete', ({ content, slide, isError }) => {
        const image = content.element;
        if (
            cancelled ||
            viewer.isDestroying ||
            isError ||
            !(image instanceof HTMLImageElement) ||
            !image.naturalWidth
        )
            return;
        const selected = images[slide.index];
        if (!selected) return;
        const resolution = `${image.naturalWidth} × ${image.naturalHeight}`;
        const metadataChanged =
            selected.width !== image.naturalWidth ||
            selected.height !== image.naturalHeight ||
            selected.resolution !== resolution;
        selected.width = image.naturalWidth;
        selected.height = image.naturalHeight;
        selected.resolution = resolution;
        if (metadataChanged && slide.index === viewer.currIndex) renderToolbar();
        if (content.width === image.naturalWidth && content.height === image.naturalHeight) return;
        content.width = slide.width = image.naturalWidth;
        content.height = slide.height = image.naturalHeight;
        Object.assign(dataSource[slide.index]!, {
            width: image.naturalWidth,
            height: image.naturalHeight,
        });
        slide.resize();
    });
    const observer = surface ? new ResizeObserver(recenter) : null;
    let toolbarHost: HTMLElement | undefined;
    let actionAfterClose: (() => void) | undefined;
    let actionAfterOpen: (() => void) | undefined;
    function closeWithAction(action: () => void) {
        if (cancelled || viewer.isDestroying) return;
        if (viewer.opener.isOpening) {
            actionAfterOpen = action;
            return;
        }
        if (!viewer.opener.isOpen) return;
        actionAfterClose = action;
        viewer.close();
    }
    function renderToolbar() {
        if (!toolbarHost) return;
        const selected = images[viewer.currIndex];
        const slide = viewer.currSlide;
        const item = dataSource[viewer.currIndex];
        const actions = selected?.actions;
        const width = selected?.width || selected?.element?.naturalWidth || undefined;
        const height = selected?.height || selected?.element?.naturalHeight || undefined;
        const toolbar = h(ImagePreviewToolbar, {
            imageKey: viewer.currIndex,
            actions: actions
                ? {
                      copy: () =>
                          images[viewer.currIndex]?.actions?.copy() ?? Promise.resolve(false),
                      save: () =>
                          images[viewer.currIndex]?.actions?.save() ?? Promise.resolve(false),
                      reference: actions.reference
                          ? () => {
                                const current = images[viewer.currIndex]?.actions?.reference;
                                if (current) closeWithAction(current);
                            }
                          : undefined,
                  }
                : undefined,
            edit: actions?.edit ? startEditing : undefined,
            resolution:
                selected?.resolution ?? (width && height ? `${width} × ${height}` : undefined),
            fileName: selected?.fileName ?? selected?.name,
            fileSize: selected?.fileSize,
            mediaType: selected?.mediaType,
            width,
            height,
            position:
                images.length > 1
                    ? { index: viewer.currIndex + 1, total: images.length }
                    : undefined,
            editing: editing && Boolean(selected),
            toolbarEditing: (editing || pendingInitialEdit) && Boolean(selected),
            image: selected
                ? {
                      src: selected.src,
                      name: selected.name,
                      width: slide?.width || item?.width,
                      height: slide?.height || item?.height,
                      initialStrokes: selected.initialStrokes,
                  }
                : undefined,
            onCancelEdit: () => setEditing(false),
            onClosePreview: () => closeWithAction(() => {}),
            onEditorReady: () => {
                if (!editing) return;
                editorReady = true;
                applyEditingVisibility();
            },
            onApplyEdit: applyRegion,
        });
        if (options.appContext) toolbar.appContext = options.appContext;
        render(toolbar, toolbarHost);
    }
    function setEditing(next: boolean) {
        editing = next;
        if (!next) editorReady = false;
        // PhotoSwipe must not slide, zoom, pan or close underneath the painting surface.
        viewer.options.arrowKeys = !next && images.length > 1;
        viewer.options.wheelToZoom = !next;
        viewer.options.allowPanToNext = !next;
        viewer.options.pinchToClose = !next;
        viewer.options.closeOnVerticalDrag = !next;
        viewer.options.imageClickAction = next ? false : 'zoom';
        viewer.options.bgClickAction = next ? false : 'close';
        viewer.element?.classList.toggle('touchai-image-preview--editing', next);
        applyEditingVisibility();
        renderToolbar();
        // Leaving the painting surface removes the element that held focus; keep keys
        // (Escape, arrows) inside the preview instead of dropping them on the body.
        if (!next) viewer.element?.focus({ preventScroll: true });
    }
    function applyEditingVisibility() {
        const container = viewer.currSlide?.container;
        if (!container) return;
        // Keep the underlying PhotoSwipe picture visible until both the opening zoom
        // finished and the painting surface decoded its image, avoiding a blank flash.
        const hidePicture = editing && editorReady && viewer.opener.isOpen;
        for (const image of container.querySelectorAll<HTMLImageElement>('img.pswp__img'))
            image.style.visibility = hidePicture ? 'hidden' : '';
    }
    function startEditing() {
        if (cancelled || viewer.isDestroying || !images[viewer.currIndex]?.actions?.edit) return;
        closeMenu(true);
        setEditing(true);
    }
    function applyRegion(
        region: {
            mask?: Uint8Array;
            base?: Uint8Array;
            strokes?: RegionStroke[];
            expand?: RegionRect;
        },
        instruction: string
    ) {
        const action = images[viewer.currIndex]?.actions?.edit;
        setEditing(false);
        if (action) closeWithAction(() => action(region, instruction));
    }
    viewer.on('destroy', () => {
        clearCornerAnimation();
        restoreThumbnail();
        document.removeEventListener('keydown', handleSurfaceKeyDown);
        options.onControlsTarget?.(null);
        closeMenu();
        window.cancelAnimationFrame(recenterFrame);
        viewer.element?.removeEventListener('contextmenu', showMenu);
        observer?.disconnect();
        if (toolbarHost) {
            render(null, toolbarHost);
            toolbarHost.remove();
            toolbarHost = undefined;
        }
        iconHosts.forEach((element) => render(null, element));
        onClose();
        if (cancelled) return;

        const selected = images[viewer.currIndex];
        const thumbnail = selected?.focusTarget?.();
        thumbnail?.focus({ preventScroll: thumbnail === trigger });
        if (!thumbnail || document.activeElement !== thumbnail) {
            const fallback = returnFocusTo.isConnected ? returnFocusTo : trigger;
            if (fallback.isConnected) {
                fallback.focus({ preventScroll: true });
            }
        }
        const action = actionAfterClose;
        actionAfterClose = undefined;
        if (action) void nextTick(action);
    });
    viewer.on('afterInit', () => {
        viewer.element?.addEventListener('contextmenu', showMenu);
        // Close on Escape straight from the document: PhotoSwipe's own keyboard route is
        // unreliable once focus moved into the region editor and back.
        document.addEventListener('keydown', handleSurfaceKeyDown);
        toolbarHost = document.createElement('div');
        viewer.element?.append(toolbarHost);
        renderToolbar();
        const topBar = viewer.element?.querySelector<HTMLElement>('.pswp__top-bar');
        if (topBar) {
            // Keep top-bar interactions (window controls and titlebar dragging) from
            // triggering PhotoSwipe's background tap-to-close gesture.
            const stop = (event: Event) => event.stopPropagation();
            topBar.addEventListener('pointerdown', stop);
            topBar.addEventListener('pointerup', stop);
            if (options.startDragging) {
                topBar.addEventListener('mousedown', (event) => {
                    if (event.button !== 0) return;
                    if (event.target instanceof Element && event.target.closest('button')) return;
                    void options.startDragging?.(event);
                });
            }
        }
        syncOffset();
        viewer.element?.setAttribute('aria-label', t('imagePreview.title'));
        viewer.element?.setAttribute('data-local-keyboard', '');
        if (surface) observer?.observe(surface);
    });
    viewer.init();
    return {
        destroy() {
            cancelled = true;
            viewer.options.trapFocus = false;
            actionAfterOpen = undefined;
            actionAfterClose = undefined;
            if (viewer.opener.isOpening) {
                viewer.element?.style.setProperty('visibility', 'hidden');
            } else viewer.destroy();
        },
    };
}
