import { inject, type InjectionKey } from 'vue';

import type { StorageApi } from '@/app/workflows/storage/contracts';
export type { StorageApi } from '@/app/workflows/storage/contracts';
export type { DataOperationStatus } from '@/contracts/dataOperation';
export { isDataOperationBusy } from '@/contracts/dataOperation';
export type {
    DataLocationInfo,
    StorageAgeRange,
    StorageCategory,
    StorageCategoryPart,
    StorageCategoryPartUsage,
    StorageCleanupResult,
    StorageCleanupSelection,
    StorageHistoryKind,
    StorageItem,
    StorageItemGroup,
    StorageItemPeriod,
    StorageItemsPage,
    StorageItemsQuery,
    StorageScanProgress,
    StorageSummary,
} from '@/contracts/storage';
export {
    CACHE_STORAGE_CATEGORIES,
    isCacheOnlyStorageCleanup,
    SAFE_STORAGE_CATEGORIES,
} from '@/contracts/storage';

export const storageApiKey: InjectionKey<StorageApi> = Symbol('touchai.storage');

export function useStorageApi(): StorageApi {
    const api = inject(storageApiKey);
    if (!api) throw new Error('STORAGE_UNAVAILABLE');
    return api;
}
