export interface ImageMargins {
    left: number;
    right: number;
    top: number;
    bottom: number;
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
    return { mask: maskBytes, base: await png(padded) };
}
