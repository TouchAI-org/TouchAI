import type { OperationCapabilities } from '../contracts/operations';

export function imageControls(
    catalogId: string,
    declaration: OperationCapabilities | undefined,
    catalog?: {
        fileInput: boolean;
        maskInput: boolean;
        maxImagesPerCall?: number;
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
        maxCount: Math.max(
            1,
            Math.min(4, declaration?.maxBatchSize ?? catalog?.maxImagesPerCall ?? 1)
        ),
    };
}
