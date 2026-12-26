import { inject, type InjectionKey } from 'vue';

import type { DataManagementApi } from '@/app/workflows/data-management/contracts';
import { DataManagementError } from '@/app/workflows/data-management/contracts';
import { t } from '@/i18n';

const backupMessages = {
    BACKUP_CONFLICT: 'miniapp.backup.conflict',
    BACKUP_DATABASE_FAILED: 'miniapp.backup.databaseFailed',
    BACKUP_RESTORE_UNCERTAIN: 'miniapp.backup.restoreUncertain',
    BACKUP_EXPORT_UNCERTAIN: 'miniapp.backup.exportUncertain',
    FILE_EXISTS: 'miniapp.backup.exists',
    BACKUP_LIMIT: 'miniapp.backup.limit',
    STORAGE_LIMIT: 'miniapp.backup.limit',
    MINIAPP_BUSY: 'settings.miniapps.manage.busy',
    BACKUP_INVALID: 'miniapp.backup.invalid',
    INVALID_RECORD: 'miniapp.backup.invalid',
    UNSUPPORTED_RECORD: 'settings.miniapps.manage.unsupported',
    UNSAFE_PACKAGE: 'miniapp.backup.invalid',
    DATA_SCHEMA_MISMATCH: 'miniapp.backup.invalid',
    INCOMPLETE_OPERATION: 'settings.miniapps.manage.incomplete',
} as const;

export function describeBackupFailure(error: unknown): string | null {
    const code =
        typeof error === 'object' && error !== null && 'code' in error ? error.code : error;
    return typeof code === 'string' && Object.prototype.hasOwnProperty.call(backupMessages, code)
        ? t(backupMessages[code as keyof typeof backupMessages])
        : null;
}

export type {
    BackupSelection,
    DataManagementApi,
    DataStats,
    ImportMode,
    ProgressCallback,
} from '@/app/workflows/data-management/contracts';
export {
    DataManagementError,
    isDatabaseBackupCancelledError,
    isDatabaseBackupCommittedError,
} from '@/app/workflows/data-management/contracts';
export { backupMode, backupSelection } from '@/config/backupSelection';
export const dataManagementApiKey: InjectionKey<DataManagementApi> = Symbol(
    'touchai.settings.data-management'
);
export function useDataManagementApi(): DataManagementApi {
    const api = inject(dataManagementApiKey);
    if (!api) throw new DataManagementError('DATA_MANAGEMENT_UNAVAILABLE');
    return api;
}
