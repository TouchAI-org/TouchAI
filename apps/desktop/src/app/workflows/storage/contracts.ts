import type { DataOperationStatus } from '@/contracts/dataOperation';
import type {
    DataLocationInfo,
    StorageCleanupResult,
    StorageCleanupSelection,
    StorageItemsPage,
    StorageItemsQuery,
    StorageScanProgress,
    StorageSummary,
} from '@/contracts/storage';

export interface StorageApi {
    observeOperation(listener: (status: DataOperationStatus | null) => void): Promise<() => void>;
    cancelOperation(id: string): Promise<void>;
    acknowledgeOperation(id: string): Promise<void>;
    getLocation(): Promise<DataLocationInfo>;
    scheduleMove(destination: string): Promise<DataLocationInfo>;
    cancelMove(): Promise<DataLocationInfo>;
    scan(onProgress?: (progress: StorageScanProgress) => void): Promise<StorageSummary>;
    listItems(query: StorageItemsQuery): Promise<StorageItemsPage>;
    clearItems(): Promise<void>;
    cleanupSelected(selection: StorageCleanupSelection): Promise<StorageCleanupResult>;
    acquireActivity(paths?: string[]): Promise<() => Promise<void>>;
    chooseDestination(): Promise<string | string[] | null>;
    relaunch(): Promise<void>;
}
