const IMAGE_FORMATS: Record<string, string> = {
    png: 'PNG',
    jpeg: 'JPEG',
    jpg: 'JPEG',
    webp: 'WebP',
    gif: 'GIF',
    svg: 'SVG',
    'svg+xml': 'SVG',
    avif: 'AVIF',
    bmp: 'BMP',
    tiff: 'TIFF',
    tif: 'TIFF',
    'x-icon': 'ICO',
    'vnd.microsoft.icon': 'ICO',
    heic: 'HEIC',
    heif: 'HEIF',
};

const COMMON_ASPECT_RATIOS: ReadonlyArray<readonly [number, number]> = [
    [1, 1],
    [16, 9],
    [9, 16],
    [4, 3],
    [3, 4],
    [3, 2],
    [2, 3],
    [21, 9],
    [9, 21],
    [5, 4],
    [4, 5],
    [16, 10],
    [10, 16],
    [5, 3],
    [3, 5],
    [7, 4],
    [4, 7],
    [2, 1],
    [1, 2],
];

function normalizeMediaSubtype(mediaType: string | undefined): string | undefined {
    const normalized = mediaType?.split(';')[0]?.trim().toLowerCase();
    if (!normalized?.startsWith('image/')) return undefined;
    return normalized.slice('image/'.length);
}

export function formatImageFormat(mediaType?: string, fileName?: string): string | undefined {
    const subtype = normalizeMediaSubtype(mediaType);
    if (subtype) return IMAGE_FORMATS[subtype] ?? subtype.toUpperCase();
    const extension = /\.([a-z0-9]+)$/i.exec(fileName ?? '')?.[1]?.toLowerCase();
    if (!extension) return undefined;
    return IMAGE_FORMATS[extension] ?? extension.toUpperCase();
}

function greatestCommonDivisor(first: number, second: number): number {
    let left = first;
    let right = second;
    while (right) [left, right] = [right, left % right];
    return left;
}

export function formatAspectRatio(width?: number, height?: number): string | undefined {
    if (!width || !height || width <= 0 || height <= 0) return undefined;
    const roundedWidth = Math.round(width);
    const roundedHeight = Math.round(height);
    const divisor = greatestCommonDivisor(roundedWidth, roundedHeight);
    const ratioWidth = roundedWidth / divisor;
    const ratioHeight = roundedHeight / divisor;
    if (ratioWidth <= 64 && ratioHeight <= 64) return `${ratioWidth}:${ratioHeight}`;
    const ratio = width / height;
    for (const [commonWidth, commonHeight] of COMMON_ASPECT_RATIOS) {
        const commonRatio = commonWidth / commonHeight;
        if (Math.abs(ratio - commonRatio) / commonRatio < 0.01) {
            return `${commonWidth}:${commonHeight}`;
        }
    }
    return `${ratio.toFixed(2)}:1`;
}
