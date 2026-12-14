import type { OperationCapabilities } from '../contracts/operations';

export const DEFAULT_IMAGE_SIZES = ['1024x1024', '1536x1024', '1024x1536'] as const;

/** Ratios commonly offered by image products, all legal custom dimensions. */
export const IMAGE_SIZE_PRESETS = [
    { label: '1:1', size: '1024x1024' },
    { label: '4:3', size: '1024x768' },
    { label: '3:4', size: '768x1024' },
    { label: '5:4', size: '1280x1024' },
    { label: '4:5', size: '1024x1280' },
    { label: '3:2', size: '1536x1024' },
    { label: '2:3', size: '1024x1536' },
    { label: '16:9', size: '1536x864' },
    { label: '9:16', size: '864x1536' },
    { label: '2:1', size: '1536x768' },
    { label: '1:2', size: '768x1536' },
    { label: '21:9', size: '2016x864' },
    { label: '9:21', size: '864x2016' },
] as const;

export function isCustomImageSize(size: string): boolean {
    const match = /^(\d{2,4})x(\d{2,4})$/.exec(size);
    if (!match) return false;
    const width = Number(match[1]);
    const height = Number(match[2]);
    if (width % 16 !== 0 || height % 16 !== 0) return false;
    if (width > 3840 || height > 3840) return false;
    const area = width * height;
    if (area < 655_360 || area > 8_294_400) return false;
    const ratio = width / height;
    return ratio >= 1 / 3 && ratio <= 3;
}

export function isImageSizeAllowed(
    size: string,
    controls: { sizes?: readonly string[]; customSizes?: boolean }
): boolean {
    if (controls.customSizes) return isCustomImageSize(size);
    return (controls.sizes?.length ? controls.sizes : DEFAULT_IMAGE_SIZES).some(
        (candidate) => candidate === size
    );
}

export function imageControls(
    catalogId: string,
    declaration: OperationCapabilities | undefined,
    catalog?: {
        fileInput: boolean;
        maskInput: boolean;
        maxImagesPerCall?: number;
        sizes?: readonly string[];
        customSizes?: boolean;
    }
) {
    const edit = declaration?.imageModes
        ? declaration.imageModes.includes('edit')
        : catalog?.fileInput === true;
    const gptImage = Boolean(catalog && catalogId.startsWith('gpt-image-'));
    return {
        edit,
        mask: edit && catalog?.maskInput === true,
        size: gptImage,
        quality: gptImage,
        sizes: catalog?.sizes,
        customSizes: catalog?.customSizes === true,
        maxCount: Math.max(
            1,
            Math.min(
                10,
                declaration?.maxBatchSize ?? catalog?.maxImagesPerCall ?? (declaration ? 4 : 1)
            )
        ),
    };
}
