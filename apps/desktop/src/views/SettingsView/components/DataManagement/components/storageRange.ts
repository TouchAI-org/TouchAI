import type { StorageItemPeriod } from '@/app/api/settings/storage';

export interface CleanupRange {
    value: string;
    start: string;
    end: string;
}

export function emptyRange(): CleanupRange {
    return { value: 'all', start: '', end: '' };
}

export function cleanupPeriod(
    range: CleanupRange,
    now: number
): StorageItemPeriod | null | undefined {
    if (range.value === 'all') return undefined;
    if (['7', '30', '90'].includes(range.value))
        return { start: 0, end: Math.floor(now / 1000) - Number(range.value) * 86400 };
    if (range.value !== 'custom' || !range.start || !range.end || range.start > range.end)
        return null;
    const start = new Date(`${range.start}T00:00:00`);
    const end = new Date(`${range.end}T00:00:00`);
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || start.getTime() < 0)
        return null;
    end.setDate(end.getDate() + 1);
    return { start: start.getTime() / 1000, end: end.getTime() / 1000 };
}
