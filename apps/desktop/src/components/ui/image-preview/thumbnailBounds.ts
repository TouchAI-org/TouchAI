export interface ThumbnailSourceBounds {
    borderRadius?: string;
    height: number;
    imageHeight: number;
    imageWidth: number;
    left: number;
    top: number;
    width: number;
}

export interface PreviewThumbBounds {
    innerRect: {
        h: number;
        w: number;
        x: number;
        y: number;
    };
    w: number;
    x: number;
    y: number;
}

type Rect = Pick<DOMRect, 'height' | 'left' | 'top' | 'width'>;

export function thumbnailSourceFromElement(
    element: HTMLElement
): ThumbnailSourceBounds | undefined {
    const visual = element instanceof HTMLImageElement ? element : element.querySelector('img');
    if (!visual) return undefined;

    const rect = visual.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return undefined;

    const corners = [
        ['left', 'top', 'borderTopLeftRadius'],
        ['right', 'top', 'borderTopRightRadius'],
        ['right', 'bottom', 'borderBottomRightRadius'],
        ['left', 'bottom', 'borderBottomLeftRadius'],
    ] as const;
    const radii = corners.map(() => ({ horizontal: 0, vertical: 0 }));
    for (let layer: HTMLElement | null = visual; layer; layer = layer.parentElement) {
        const style = getComputedStyle(layer);
        if (
            layer !== visual &&
            !['hidden', 'clip'].includes(style.overflowX) &&
            !['hidden', 'clip'].includes(style.overflowY)
        )
            continue;
        const bounds = layer.getBoundingClientRect();
        corners.forEach(([horizontal, vertical, property], index) => {
            if (
                Math.abs(bounds[horizontal] - rect[horizontal]) >= 1 ||
                Math.abs(bounds[vertical] - rect[vertical]) >= 1
            )
                return;
            const [radiusX = '0px', radiusY = radiusX] = style[property].trim().split(/\s+/);
            const pixels = (value: string, length: number) =>
                (Number.parseFloat(value) || 0) * (value.endsWith('%') ? length / 100 : 1);
            radii[index]!.horizontal = Math.max(
                radii[index]!.horizontal,
                pixels(radiusX, bounds.width)
            );
            radii[index]!.vertical = Math.max(
                radii[index]!.vertical,
                pixels(radiusY, bounds.height)
            );
        });
    }

    return {
        borderRadius: `${radii.map((radius) => `${radius.horizontal}px`).join(' ')} / ${radii
            .map((radius) => `${radius.vertical}px`)
            .join(' ')}`,
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        imageWidth:
            visual instanceof HTMLImageElement && visual.naturalWidth > 0
                ? visual.naturalWidth
                : rect.width,
        imageHeight:
            visual instanceof HTMLImageElement && visual.naturalHeight > 0
                ? visual.naturalHeight
                : rect.height,
    };
}

export function croppedThumbnailBounds(
    source: ThumbnailSourceBounds,
    surface?: Pick<Rect, 'left' | 'top'>
): PreviewThumbBounds {
    const fill = Math.max(source.width / source.imageWidth, source.height / source.imageHeight);
    const scaledWidth = source.imageWidth * fill;
    const offsetX = (source.width - scaledWidth) / 2;
    const offsetY = (source.height - source.imageHeight * fill) / 2;

    return {
        x: source.left + offsetX - (surface?.left ?? 0),
        y: source.top + offsetY - (surface?.top ?? 0),
        w: scaledWidth,
        innerRect: {
            w: source.width,
            h: source.height,
            x: offsetX,
            y: offsetY,
        },
    };
}
