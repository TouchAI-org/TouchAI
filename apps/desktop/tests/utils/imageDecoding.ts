import { vi } from 'vitest';

export function mockImageDecoding() {
    const decode = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    const images: HTMLImageElement[] = [];
    vi.stubGlobal('Image', function () {
        const image = document.createElement('img');
        image.decode = decode;
        Object.defineProperties(image, {
            naturalWidth: { configurable: true, value: 1024 },
            naturalHeight: { configurable: true, value: 1024 },
        });
        images.push(image);
        return image;
    });
    return { decode, images };
}
