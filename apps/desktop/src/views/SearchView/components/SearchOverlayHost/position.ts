export type SearchOverlaySide = 'top' | 'bottom';
export type SearchOverlayAlign = 'start' | 'center' | 'end';

export interface SearchOverlayRect {
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
}

export interface SearchOverlaySize {
    width: number;
    height: number;
}

export interface SearchOverlayViewport {
    width: number;
    height: number;
}

export interface SearchOverlayPositionOptions {
    anchor: SearchOverlayRect;
    overlay: SearchOverlaySize;
    viewport: SearchOverlayViewport;
    preferredSide?: SearchOverlaySide;
    align?: SearchOverlayAlign;
    gap?: number;
    viewportPadding?: number;
    /**
     * Whether the overlay may move to the opposite side of its anchor.
     *
     * Only enable this when the viewport is fixed. A bounded host grows to
     * `requiredViewportHeight`, so flipping to the top there would put the overlay inside the
     * surface instead of below it.
     */
    allowFlip?: boolean;
    /** Hard native work-area limit, independent of the host's current compact size. */
    maxViewportHeight?: number;
    minimumContentHeight?: number;
    /** Unpadded work-area midpoint for a compact picker, in host CSS pixels. */
    compactWorkAreaMidpoint?: number;
    minViewportTop?: number;
    minViewportLeft?: number;
    maxViewportRight?: number;
    overlayOnAnchor?: boolean;
}

export interface SearchOverlayPosition {
    left: number;
    top: number;
    bottom?: number;
    side: SearchOverlaySide;
    requiredViewportHeight: number | null;
    maxHeight?: number;
    maxWidth?: number;
}

function clamp(value: number, minimum: number, maximum: number): number {
    if (maximum < minimum) {
        return minimum;
    }

    return Math.min(Math.max(value, minimum), maximum);
}

function resolveAlignedLeft(
    anchor: SearchOverlayRect,
    overlayWidth: number,
    align: SearchOverlayAlign
): number {
    if (align === 'end') {
        return anchor.right - overlayWidth;
    }

    if (align === 'center') {
        return anchor.left + (anchor.width - overlayWidth) / 2;
    }

    return anchor.left;
}

export function calculateSearchOverlayPosition(
    options: SearchOverlayPositionOptions
): SearchOverlayPosition {
    const preferredSide = options.preferredSide ?? 'bottom';
    const align = options.overlayOnAnchor ? 'start' : (options.align ?? 'start');
    const gap = options.gap ?? 8;
    const viewportPadding = options.viewportPadding ?? 8;
    const minimumTop = (options.minViewportTop ?? 0) + viewportPadding;
    const spaceAbove = options.anchor.top - minimumTop - gap;
    const viewportHeight = options.maxViewportHeight ?? options.viewport.height;
    const anchorBottom = options.overlayOnAnchor ? options.anchor.top : options.anchor.bottom;
    const spaceBelow = viewportHeight - viewportPadding - anchorBottom - gap;
    const hardLimit = options.maxViewportHeight !== undefined;
    let side = preferredSide;
    if (hardLimit && !options.overlayOnAnchor && options.compactWorkAreaMidpoint !== undefined) {
        // A bar straddling the display midpoint opens down, regardless of list height or shadow.
        side =
            spaceAbove > 0 &&
            (options.anchor.top > options.compactWorkAreaMidpoint || spaceBelow <= 0)
                ? 'top'
                : 'bottom';
    } else if (!options.overlayOnAnchor && (hardLimit || (options.allowFlip ?? true))) {
        const preferredSpace = preferredSide === 'bottom' ? spaceBelow : spaceAbove;
        const oppositeSpace = preferredSide === 'bottom' ? spaceAbove : spaceBelow;
        if (
            preferredSpace < options.overlay.height &&
            (oppositeSpace >= options.overlay.height ||
                (hardLimit && oppositeSpace > preferredSpace))
        ) {
            side = preferredSide === 'bottom' ? 'top' : 'bottom';
        }
    }
    const availableHeight = Math.max(0, viewportHeight - minimumTop - viewportPadding);
    const sideHeight = side === 'top' ? spaceAbove : spaceBelow;
    const useWorkArea =
        hardLimit &&
        options.minimumContentHeight !== undefined &&
        Math.max(spaceAbove, spaceBelow) < options.minimumContentHeight;
    const maxHeight = hardLimit
        ? useWorkArea
            ? availableHeight
            : clamp(sideHeight, 0, availableHeight)
        : undefined;
    const overlayHeight = Math.min(options.overlay.height, maxHeight ?? Infinity);
    const naturalTop =
        side === 'bottom' ? anchorBottom + gap : options.anchor.top - gap - overlayHeight;
    const minimumLeft = (options.minViewportLeft ?? 0) + viewportPadding;
    const viewportRight = options.maxViewportRight ?? options.viewport.width;
    const maxWidth =
        options.maxViewportRight === undefined
            ? undefined
            : Math.max(0, viewportRight - viewportPadding - minimumLeft);
    const overlayWidth = Math.min(options.overlay.width, maxWidth ?? Infinity);
    const maximumLeft = viewportRight - viewportPadding - overlayWidth;
    const maximumTop = viewportHeight - viewportPadding - overlayHeight;
    // Content-bounded hosts grow after measurement. Keep the natural anchor during that resize.
    const top =
        !hardLimit && side === 'bottom'
            ? Math.max(naturalTop, minimumTop)
            : clamp(naturalTop, minimumTop, maximumTop);
    const requiredViewportHeight =
        side === 'bottom'
            ? (useWorkArea ? top : naturalTop) + overlayHeight + viewportPadding
            : null;

    return {
        left: clamp(
            resolveAlignedLeft(options.anchor, overlayWidth, align),
            minimumLeft,
            maximumLeft
        ),
        top,
        // An upward picker grows away from the bar, including the frame before ResizeObserver runs.
        ...(side === 'top' ? { bottom: options.viewport.height - top - overlayHeight } : {}),
        side,
        requiredViewportHeight,
        ...(maxHeight === undefined ? {} : { maxHeight }),
        ...(maxWidth === undefined ? {} : { maxWidth }),
    };
}
