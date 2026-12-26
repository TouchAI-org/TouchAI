import type { ImportMode } from '@/contracts/backup';
import type { StorageCleanupResult, StorageCleanupSelection } from '@/contracts/storage';
export type { BackupSelection, ImportMode } from '@/contracts/backup';
export type HistoryCategory = 'sessions' | 'messages' | 'sessionTurns';
export interface DataStats {
    sessions: number;
    messages: number;
    sessionTurns: number;
}
export interface ProgressCallback {
    (message: string, progress?: number): void;
}
export const dataManagementErrorCodes = [
    'DATABASE_BACKUP_CANCELLED',
    'DATABASE_BACKUP_COMMITTED',
    'DATABASE_BACKUP_ARCHIVE_REQUIRED',
    'DATABASE_BACKUP_SCOPE_UNAVAILABLE',
    'DATABASE_IMPORT_USAGE_CONFLICT',
    'DATA_MANAGEMENT_UNAVAILABLE',
    'DATA_MANAGEMENT_UNCONFIRMED',
    'storage_busy',
    'storage_scan_incomplete',
    'storage_invalid_path',
    'storage_insufficient_space',
    'storage_io_failed',
    'storage_settings_protected',
    'storage_system_skills_protected',
    'storage_operation_cancelled',
    'storage_operation_interrupted',
    'storage_operation_not_cancellable',
    'BACKUP_CONFLICT',
    'BACKUP_DATABASE_FAILED',
    'BACKUP_RESTORE_UNCERTAIN',
    'BACKUP_EXPORT_UNCERTAIN',
    'FILE_EXISTS',
    'BACKUP_LIMIT',
    'STORAGE_LIMIT',
    'MINIAPP_BUSY',
    'BACKUP_INVALID',
    'INVALID_RECORD',
    'UNSUPPORTED_RECORD',
    'UNSAFE_PACKAGE',
    'DATA_SCHEMA_MISMATCH',
    'INCOMPLETE_OPERATION',
] as const;
export class DataManagementError extends Error {
    constructor(
        readonly code: (typeof dataManagementErrorCodes)[number],
        message: string = code
    ) {
        super(message);
        this.name = 'DataManagementError';
    }
}
export function isDatabaseBackupCancelledError(error: unknown): boolean {
    return (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error.code === 'DATABASE_BACKUP_CANCELLED' || error.code === 'storage_operation_cancelled')
    );
}
export interface DataManagementHost {
    cleanupSelected(
        selection: StorageCleanupSelection,
        operationId?: string
    ): Promise<StorageCleanupResult>;
    stats(): Promise<DataStats>;
    clear(category: HistoryCategory): Promise<void>;
    exportBackup(targetPath: string, mode?: ImportMode, operationId?: string): Promise<void>;
    backupScope(sourcePath: string, operationId?: string): Promise<ImportMode>;
    importBackup(sourcePath: string, mode: ImportMode, operationId?: string): Promise<void>;
}
export interface DataManagementApi {
    cleanupSelected(selection: StorageCleanupSelection): Promise<StorageCleanupResult>;
    stats(): Promise<DataStats>;
    clear(category: HistoryCategory): Promise<void>;
    exportDatabase(onProgress?: ProgressCallback, mode?: ImportMode): Promise<string>;
    selectImport(): Promise<{ path: string; scope: ImportMode } | null>;
    importDatabase(
        mode: ImportMode,
        onProgress?: ProgressCallback,
        selectedPath?: string
    ): Promise<boolean>;
    relaunch(): Promise<void>;
}

export function isDatabaseBackupCommittedError(error: unknown): boolean {
    return (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'DATABASE_BACKUP_COMMITTED'
    );
}
