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
    /** Choose by work-area space rather than the height of the current results. */
    preferMoreSpace?: boolean;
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
    minViewportTop?: number;
    minViewportLeft?: number;
    maxViewportRight?: number;
    overlayOnAnchor?: boolean;
}

export interface SearchOverlayPosition {
    left: number;
    top: number;
    /** Fixed bottom inset for an upward-opening overlay to grow away from its anchor. */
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
    const preferredSpace = preferredSide === 'bottom' ? spaceBelow : spaceAbove;
    const oppositeSpace = preferredSide === 'bottom' ? spaceAbove : spaceBelow;
    const hardLimit = options.maxViewportHeight !== undefined;
    const allowFlip = !options.overlayOnAnchor && (hardLimit || (options.allowFlip ?? true));
    const shouldFlip =
        options.preferMoreSpace && hardLimit
            ? oppositeSpace > preferredSpace
            : preferredSpace < options.overlay.height &&
              (oppositeSpace >= options.overlay.height ||
                  (hardLimit && oppositeSpace > preferredSpace));
    const side =
        allowFlip && shouldFlip ? (preferredSide === 'bottom' ? 'top' : 'bottom') : preferredSide;
    const maxHeight = hardLimit
        ? Math.max(
              0,
              Math.min(
                  side === 'top' ? spaceAbove : spaceBelow,
                  viewportHeight - minimumTop - viewportPadding
              )
          )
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
    const requiredViewportHeight =
        side === 'bottom' ? naturalTop + overlayHeight + viewportPadding : null;
    // A content-bounded native host grows to fit a bottom overlay after this measurement.
    // Clamping to its temporary height would reveal the overlay at the top edge first.
    const top =
        !hardLimit && side === 'bottom'
            ? Math.max(naturalTop, minimumTop)
            : clamp(naturalTop, minimumTop, maximumTop);

    return {
        left: clamp(
            resolveAlignedLeft(options.anchor, overlayWidth, align),
            minimumLeft,
            maximumLeft
        ),
        top,
        ...(side === 'top' ? { bottom: options.viewport.height - top - overlayHeight } : {}),
        side,
        requiredViewportHeight,
        ...(maxHeight === undefined ? {} : { maxHeight }),
        ...(maxWidth === undefined ? {} : { maxWidth }),
    };
}
