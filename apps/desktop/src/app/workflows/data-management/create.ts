import { log } from '@/platform/diagnostics';

import type { DataManagementHost, ImportMode } from './contracts';
import {
    DataManagementError,
    dataManagementErrorCodes,
    isDatabaseBackupCommittedError,
} from './contracts';

function backupError(error: unknown): unknown {
    const message = typeof error === 'string' ? error : error instanceof Error ? error.message : '';
    const code = dataManagementErrorCodes.find((code) => code === message);
    if (code) return new DataManagementError(code);
    if (message.startsWith('database_import_committed:'))
        return new DataManagementError('DATABASE_BACKUP_COMMITTED');
    if (message.startsWith('database_backup_scope_unavailable'))
        return new DataManagementError('DATABASE_BACKUP_SCOPE_UNAVAILABLE');
    if (message.startsWith('database_import_usage_conflict'))
        return new DataManagementError('DATABASE_IMPORT_USAGE_CONFLICT');
    return error;
}

export function createDataManagement(input: {
    history: Pick<DataManagementHost, 'stats' | 'clear'>;
    backup: Pick<DataManagementHost, 'exportBackup' | 'importBackup' | 'backupScope'>;
    cleanupSelected: DataManagementHost['cleanupSelected'];
    recordImport(mode: ImportMode): Promise<void>;
}) {
    let disposed = false;
    let active: Promise<unknown> | undefined;
    function requireOpen() {
        if (disposed) throw new DataManagementError('DATA_MANAGEMENT_UNAVAILABLE');
    }
    async function mutate<T>(operation: () => Promise<T>): Promise<T> {
        requireOpen();
        if (active) throw new DataManagementError('DATA_MANAGEMENT_UNAVAILABLE');
        const pending = Promise.resolve().then(() => {
            requireOpen();
            return operation();
        });
        active = pending;
        try {
            return await pending;
        } catch (error) {
            throw backupError(error);
        } finally {
            if (active === pending) active = undefined;
        }
    }
    return Object.freeze({
        cleanupSelected: (
            selection: Parameters<DataManagementHost['cleanupSelected']>[0],
            operationId?: string
        ) => mutate(() => input.cleanupSelected(selection, operationId)),
        async stats() {
            requireOpen();
            return input.history.stats();
        },
        clear: (category: Parameters<DataManagementHost['clear']>[0]) =>
            mutate(() => input.history.clear(category)),
        async backupScope(path: string, operationId?: string) {
            requireOpen();
            return input.backup.backupScope(path, operationId);
        },
        exportBackup: (path: string, mode: ImportMode = 'full', operationId?: string) =>
            mutate(() => input.backup.exportBackup(path, mode, operationId)),
        importBackup: (path: string, mode: ImportMode, operationId?: string) =>
            mutate(async () => {
                let committedError: unknown;
                try {
                    await input.backup.importBackup(path, mode, operationId);
                } catch (error) {
                    committedError = backupError(error);
                    if (!isDatabaseBackupCommittedError(committedError)) throw committedError;
                }
                if (!disposed) {
                    try {
                        await input.recordImport(mode);
                    } catch (error) {
                        log.warn(
                            '[DataManagement] Could not save the committed import notice',
                            error
                        );
                    }
                }
                if (committedError) throw committedError;
            }),
        async dispose() {
            disposed = true;
            await active?.catch(() => undefined);
        },
    });
}
