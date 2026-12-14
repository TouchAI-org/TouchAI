import type { RegionStroke, RegionStrokePoint } from '@/app/api/attachments/presentation';

export type { RegionStroke, RegionStrokePoint };

/** Read pixel dimensions from a PNG header without decoding the image. */
export function readPngPixelSize(bytes: Uint8Array): { width: number; height: number } | undefined {
    if (bytes.byteLength < 24) return undefined;
    const signature = [137, 80, 78, 71, 13, 10, 26, 10];
    if (!signature.every((value, index) => bytes[index] === value)) return undefined;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16);
    const height = view.getUint32(20);
    return width > 0 && height > 0 ? { width, height } : undefined;
}

export function drawRegionStrokes(
    ctx: CanvasRenderingContext2D,
    strokes: readonly RegionStroke[],
    width: number,
    height: number,
    color: string
) {
    if (!strokes.length || !width || !height) return;
    const base = Math.min(width, height);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    for (const stroke of strokes) {
        if (!stroke.points.length) continue;
        const diameter = Math.max(1, stroke.size * base);
        ctx.globalCompositeOperation = stroke.erase ? 'destination-out' : 'source-over';
        ctx.lineWidth = diameter;
        if (stroke.points.length === 1) {
            const p = stroke.points[0]!;
            ctx.beginPath();
            ctx.arc(p.x * width, p.y * height, diameter / 2, 0, Math.PI * 2);
            ctx.fill();
            continue;
        }
        ctx.beginPath();
        ctx.moveTo(stroke.points[0]!.x * width, stroke.points[0]!.y * height);
        for (let i = 1; i < stroke.points.length; i++) {
            ctx.lineTo(stroke.points[i]!.x * width, stroke.points[i]!.y * height);
        }
        ctx.stroke();
    }
    ctx.restore();
}

/**
 * Rasterizes vector selection strokes into an OpenAI-compatible edit mask PNG:
 * painted areas are transparent (alpha 0) and untouched areas are opaque (alpha 255).
 */
export async function rasterizeRegionMask(
    strokes: readonly RegionStroke[],
    width: number,
    height: number
): Promise<Uint8Array> {
    const paint = document.createElement('canvas');
    paint.width = width;
    paint.height = height;
    const paintCtx = paint.getContext('2d');
    if (!paintCtx) throw new Error('Canvas 2D unavailable');
    drawRegionStrokes(paintCtx, strokes, width, height, '#000000');

    const mask = document.createElement('canvas');
    mask.width = width;
    mask.height = height;
    const maskCtx = mask.getContext('2d');
    if (!maskCtx) throw new Error('Canvas 2D unavailable');
    maskCtx.fillStyle = '#000000';
    maskCtx.fillRect(0, 0, width, height);
    maskCtx.globalCompositeOperation = 'destination-out';
    maskCtx.drawImage(paint, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) => mask.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('Failed to export region mask');
    return new Uint8Array(await blob.arrayBuffer());
}
