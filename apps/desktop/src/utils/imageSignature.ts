function startsWithBytes(bytes: Uint8Array, signature: readonly number[]) {
    return (
        bytes.byteLength >= signature.length &&
        signature.every((value, index) => bytes[index] === value)
    );
}

function ascii(bytes: Uint8Array, offset: number, length: number) {
    if (bytes.byteLength < offset + length) return '';
    let value = '';
    for (let index = 0; index < length; index += 1) {
        value += String.fromCharCode(bytes[offset + index]!);
    }
    return value;
}

function hasAvifBrand(bytes: Uint8Array) {
    if (bytes.byteLength < 12 || ascii(bytes, 4, 4) !== 'ftyp') return false;
    const majorBrand = ascii(bytes, 8, 4);
    if (majorBrand === 'avif' || majorBrand === 'avis') return true;
    const boxSize = Math.min(bytes.byteLength, 256);
    for (let offset = 16; offset + 4 <= boxSize; offset += 4) {
        const brand = ascii(bytes, offset, 4);
        if (brand === 'avif' || brand === 'avis') return true;
    }
    return false;
}

function readUint16(bytes: Uint8Array, offset: number, littleEndian: boolean) {
    return littleEndian
        ? bytes[offset]! | (bytes[offset + 1]! << 8)
        : (bytes[offset]! << 8) | bytes[offset + 1]!;
}

function readUint32(bytes: Uint8Array, offset: number, littleEndian: boolean) {
    if (bytes.byteLength < offset + 4) return 0;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return view.getUint32(offset, littleEndian);
}

/** Read pixel dimensions from a PNG header without decoding the image. */
export function readPngPixelSize(bytes: Uint8Array): { width: number; height: number } | undefined {
    if (bytes.byteLength < 24) return undefined;
    if (
        !startsWithBytes(bytes, [137, 80, 78, 71, 13, 10, 26, 10]) ||
        ascii(bytes, 12, 4) !== 'IHDR'
    ) {
        return undefined;
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16);
    const height = view.getUint32(20);
    return width > 0 && height > 0 ? { width, height } : undefined;
}

export function detectImageMimeType(bytes: Uint8Array): string | undefined {
    if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
        return 'image/png';
    if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
    if (ascii(bytes, 0, 6) === 'GIF87a' || ascii(bytes, 0, 6) === 'GIF89a') return 'image/gif';
    if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'image/webp';
    if (
        bytes.byteLength >= 26 &&
        startsWithBytes(bytes, [0x42, 0x4d]) &&
        bytes[6] === 0 &&
        bytes[7] === 0 &&
        bytes[8] === 0 &&
        bytes[9] === 0 &&
        readUint32(bytes, 10, true) >= 26 &&
        readUint32(bytes, 14, true) >= 12
    )
        return 'image/bmp';
    if (startsWithBytes(bytes, [0x49, 0x49, 0x2a, 0x00])) {
        const offset = readUint32(bytes, 4, true);
        if (offset >= 8) return 'image/tiff';
    }
    if (startsWithBytes(bytes, [0x4d, 0x4d, 0x00, 0x2a])) {
        const offset = readUint32(bytes, 4, false);
        if (offset >= 8) return 'image/tiff';
    }
    if (
        bytes.byteLength >= 6 &&
        startsWithBytes(bytes, [0x00, 0x00, 0x01, 0x00]) &&
        readUint16(bytes, 4, true) > 0
    )
        return 'image/x-icon';
    if (hasAvifBrand(bytes)) return 'image/avif';
    return undefined;
}
