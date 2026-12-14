import { rasterizeRegionMask, readPngPixelSize, type RegionStroke } from './regionStrokes';

export interface ImageMargins {
    left: number;
    right: number;
    top: number;
    bottom: number;
}

export interface RegionSize {
    width: number;
    height: number;
}

export interface RegionRect extends RegionSize {
    x: number;
    y: number;
}

export interface PreparedRegionMask extends RegionSize {
    mask: Uint8Array;
    expand?: RegionRect;
}

export function expandedImageBounds(width: number, height: number, margins: ImageMargins) {
    const dimensions = [width, height, ...Object.values(margins)];
    const expandedWidth = width + margins.left + margins.right;
    const expandedHeight = height + margins.top + margins.bottom;
    if (
        !dimensions.every((dimension) => Number.isSafeInteger(dimension) && dimension >= 0) ||
        width < 1 ||
        height < 1 ||
        expandedWidth > 16384 ||
        expandedHeight > 16384 ||
        expandedWidth * expandedHeight > 40_000_000
    )
        throw new RangeError('IMAGE_DIMENSIONS_OUT_OF_RANGE');
    return { width: expandedWidth, height: expandedHeight, x: margins.left, y: margins.top };
}

export function scaleRegionRect(rect: RegionRect, from: RegionSize, to: RegionSize): RegionRect {
    if (
        from.width <= 0 ||
        from.height <= 0 ||
        to.width <= 0 ||
        to.height <= 0 ||
        !Number.isFinite(from.width) ||
        !Number.isFinite(from.height) ||
        !Number.isFinite(to.width) ||
        !Number.isFinite(to.height)
    )
        throw new RangeError('IMAGE_DIMENSIONS_OUT_OF_RANGE');
    const scaleX = to.width / from.width;
    const scaleY = to.height / from.height;
    const left = Math.min(to.width, Math.max(0, Math.round(rect.x * scaleX)));
    const top = Math.min(to.height, Math.max(0, Math.round(rect.y * scaleY)));
    const right = Math.min(to.width, Math.max(left, Math.round((rect.x + rect.width) * scaleX)));
    const bottom = Math.min(to.height, Math.max(top, Math.round((rect.y + rect.height) * scaleY)));
    return { x: left, y: top, width: right - left, height: bottom - top };
}

function raster(width: number, height: number) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('IMAGE_CANVAS_UNAVAILABLE');
    return context;
}

async function png(context: CanvasRenderingContext2D) {
    try {
        const blob = await new Promise<Blob>((resolve, reject) =>
            context.canvas.toBlob((result) => {
                if (result) resolve(result);
                else reject(new Error('IMAGE_ENCODE_FAILED'));
            }, 'image/png')
        );
        return new Uint8Array(await blob.arrayBuffer());
    } finally {
        context.canvas.width = context.canvas.height = 0;
    }
}

async function rasterizeExpandedRegionMask(rect: RegionRect, width: number, height: number) {
    const context = raster(width, height);
    context.fillStyle = '#000000';
    context.fillRect(rect.x, rect.y, rect.width, rect.height);
    return png(context);
}

export async function resizeMaskPng(
    mask: Uint8Array,
    width: number,
    height: number
): Promise<Uint8Array> {
    const sourceSize = readPngPixelSize(mask);
    if (sourceSize?.width === width && sourceSize.height === height) return mask;
    if (typeof createImageBitmap !== 'function') throw new Error('IMAGE_CANVAS_UNAVAILABLE');
    const bytes = mask.slice().buffer;
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    try {
        const context = raster(width, height);
        context.imageSmoothingEnabled = true;
        context.imageSmoothingQuality = 'high';
        context.drawImage(bitmap, 0, 0, width, height);
        return await png(context);
    } finally {
        bitmap.close();
    }
}

export async function prepareRegionMask(options: {
    width: number;
    height: number;
    mask?: Uint8Array;
    strokes?: readonly RegionStroke[];
    expand?: RegionRect;
    sourceSize?: RegionSize;
}): Promise<PreparedRegionMask> {
    const { width, height, mask, strokes, expand, sourceSize } = options;
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1)
        throw new RangeError('IMAGE_DIMENSIONS_OUT_OF_RANGE');
    if (expand) {
        const baseSize = sourceSize ??
            (mask ? readPngPixelSize(mask) : undefined) ?? { width, height };
        const scaled = scaleRegionRect(expand, baseSize, { width, height });
        return {
            width,
            height,
            mask: await rasterizeExpandedRegionMask(scaled, width, height),
            expand: scaled,
        };
    }
    if (strokes?.length) {
        return {
            width,
            height,
            mask: await rasterizeRegionMask(strokes, width, height),
        };
    }
    if (!mask) throw new Error('IMAGE_REGION_MASK_MISSING');
    return {
        width,
        height,
        mask: await resizeMaskPng(mask, width, height),
    };
}

export async function createRegionEdit(
    source: HTMLImageElement,
    selection: HTMLCanvasElement,
    margins: ImageMargins
) {
    const width = source.naturalWidth;
    const height = source.naturalHeight;
    const bounds = expandedImageBounds(width, height, margins);
    const mask = raster(bounds.width, bounds.height);
    mask.fillRect(bounds.x, bounds.y, width, height);
    const expanded = bounds.width !== width || bounds.height !== height;
    if (!expanded) {
        mask.globalCompositeOperation = 'destination-out';
        mask.drawImage(selection, 0, 0, width, height);
    }
    const maskBytes = await png(mask);
    if (!expanded) return { mask: maskBytes };
    const padded = raster(bounds.width, bounds.height);
    padded.drawImage(source, bounds.x, bounds.y);
    return {
        mask: maskBytes,
        base: await png(padded),
        expand: { x: bounds.x, y: bounds.y, width, height },
    };
}
