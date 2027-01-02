import type {
    StorageCategoryPart,
    StorageCategoryPartUsage,
    StorageCategoryUsage,
    StorageSummary,
} from '@/contracts/storage';

const HIDDEN_PARTS = new Set<StorageCategoryPart>(['screenshots']);

function isHiddenPart(part: StorageCategoryPartUsage): boolean {
    // Only redundant hard-link aliases are hidden. A standalone screenshot owns
    // physical bytes and must stay visible in the category, total, and chart.
    return HIDDEN_PARTS.has(part.id) && part.bytes === 0;
}

function remaining(total: number, hidden: number): number {
    return Math.max(0, total - hidden);
}

function hiddenParts(category: StorageCategoryUsage): StorageCategoryPartUsage[] {
    return (category.parts ?? []).filter(isHiddenPart);
}

export function storageCategoryForUi(category: StorageCategoryUsage): StorageCategoryUsage {
    const hidden = hiddenParts(category);
    if (!hidden.length) return category;
    const hiddenBytes = hidden.reduce((sum, part) => sum + part.bytes, 0);
    const hiddenLogical = hidden.reduce((sum, part) => sum + (part.logicalBytes ?? part.bytes), 0);
    const hiddenShared = hidden.reduce((sum, part) => sum + (part.sharedBytes ?? 0), 0);
    const hiddenUnused = hidden.reduce((sum, part) => sum + (part.unusedBytes ?? 0), 0);
    const hiddenReclaimable = hidden.reduce((sum, part) => sum + part.reclaimableBytes, 0);
    const hiddenFiles = hidden.reduce((sum, part) => sum + part.fileCount, 0);
    const hiddenUnusedFiles = hidden.reduce((sum, part) => sum + (part.unusedFileCount ?? 0), 0);
    return {
        ...category,
        bytes: remaining(category.bytes, hiddenBytes),
        logicalBytes:
            category.logicalBytes === undefined
                ? undefined
                : remaining(category.logicalBytes, hiddenLogical),
        sharedBytes:
            category.sharedBytes === undefined
                ? undefined
                : remaining(category.sharedBytes, hiddenShared),
        unusedBytes:
            category.unusedBytes === undefined
                ? undefined
                : remaining(category.unusedBytes, hiddenUnused),
        reclaimableBytes: remaining(category.reclaimableBytes, hiddenReclaimable),
        fileCount: remaining(category.fileCount, hiddenFiles),
        unusedFileCount:
            category.unusedFileCount === undefined
                ? undefined
                : remaining(category.unusedFileCount, hiddenUnusedFiles),
        parts: category.parts?.filter((part) => !isHiddenPart(part)),
    };
}

export function storageSummaryForUi(summary: StorageSummary): StorageSummary {
    if (!summary.categories.some((category) => hiddenParts(category).length)) return summary;
    const hidden = summary.categories.flatMap(hiddenParts);
    const hiddenBytes = hidden.reduce((sum, part) => sum + part.bytes, 0);
    const hiddenReclaimable = hidden.reduce((sum, part) => sum + part.reclaimableBytes, 0);
    return {
        ...summary,
        categories: summary.categories.map(storageCategoryForUi),
        totalBytes: remaining(summary.totalBytes, hiddenBytes),
        reclaimableBytes: remaining(summary.reclaimableBytes, hiddenReclaimable),
    };
}

export function hasHiddenSharedStorage(summary: StorageSummary): boolean {
    return summary.categories.some((category) =>
        hiddenParts(category).some((part) => (part.sharedBytes ?? 0) > 0)
    );
}
