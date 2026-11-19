import type { StorageItem, StorageItemGroup, StorageItemPeriod } from '@/app/api/settings/storage';

export interface ItemSelection {
    all: boolean;
    unused?: { count: number; bytes: number };
    unusedCount?: number;
    items: StorageItem[];
    excluded: StorageItem[];
    periods: StorageItemGroup[];
    bytes: number;
    count: number;
}

export function withinPeriod(item: StorageItem, period: StorageItemPeriod) {
    return item.modifiedAt >= period.start && (period.end === null || item.modifiedAt < period.end);
}

export function itemChecked(selection: ItemSelection, item: StorageItem) {
    return (
        !selection.excluded.some((entry) => entry.id === item.id) &&
        (itemCovered(selection, item) || selection.items.some((entry) => entry.id === item.id))
    );
}

export function itemCovered(selection: ItemSelection, item: StorageItem) {
    const inPeriod = selection.periods.some((period) => withinPeriod(item, period));
    return (
        selection.all ||
        (selection.unused
            ? item.unused === true && (!selection.periods.length || inPeriod)
            : inPeriod)
    );
}

export function measureSelection(
    selection: ItemSelection,
    total: number,
    bytes: number
): ItemSelection {
    const excluded = selection.excluded.filter((item) => itemCovered(selection, item));
    return {
        ...selection,
        count: Math.max(
            0,
            (selection.all
                ? total
                : selection.unused
                  ? selection.unused.count + selection.items.length
                  : selection.periods.reduce(
                        (sum, period) => sum + period.total,
                        selection.items.length
                    )) - excluded.length
        ),
        bytes: Math.max(
            0,
            (selection.all
                ? bytes
                : selection.unused
                  ? selection.unused.bytes +
                    selection.items.reduce((sum, item) => sum + item.bytes, 0)
                  : selection.periods.reduce(
                        (sum, period) => sum + period.bytes,
                        selection.items.reduce((sum, item) => sum + item.bytes, 0)
                    )) - excluded.reduce((sum, item) => sum + item.bytes, 0)
        ),
    };
}
