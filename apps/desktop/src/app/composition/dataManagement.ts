import { backupScope, exportBackup, importBackup } from '@/database/backup';
import { type AgentSessions, createHistoryMaintenance } from '@/modules/agent';
import { storage } from '@/platform/native/storage';
import { requireMainExecutionHost } from '@/platform/windows/execution';

import { createDataManagement } from '../workflows/data-management/create';
import { recordImportSuccess } from '../workflows/data-management/startup';

export function assembleDataManagement(input: Pick<AgentSessions, 'withStorageMaintenance'>) {
    requireMainExecutionHost();
    const history = createHistoryMaintenance();
    return createDataManagement({
        history: {
            stats: history.stats,
            clear: (category) => input.withStorageMaintenance(() => history.clear(category)),
        },
        cleanupSelected: (selection, operationId) =>
            input.withStorageMaintenance(
                () => storage.cleanupSelected(selection, operationId),
                (result) => !result.restartRequired
            ),
        backup: {
            backupScope,
            exportBackup,
            importBackup: async (path, mode, operationId) => {
                let committedError: unknown;
                await input.withStorageMaintenance(
                    async () => {
                        try {
                            await importBackup(path, mode, operationId);
                        } catch (error) {
                            const message =
                                typeof error === 'string'
                                    ? error
                                    : error instanceof Error
                                      ? error.message
                                      : '';
                            if (!message.startsWith('database_import_committed:')) throw error;
                            committedError = error;
                        }
                    },
                    () => false
                );
                if (committedError) throw committedError;
            },
        },
        recordImport: recordImportSuccess,
    });
}
