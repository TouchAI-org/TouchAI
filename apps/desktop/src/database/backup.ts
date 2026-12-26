// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import type { DatabaseImportMode } from '@/platform/native/database';
import { database } from '@/platform/native/database';
import { miniapps } from '@/platform/native/miniapps';

/** Native owns backup consistency, import transactions and analytics scrubbing. */
export const exportBackup = (
    targetPath: string,
    mode: DatabaseImportMode = 'full',
    operationId?: string
): Promise<void> => {
    if (targetPath.toLowerCase().endsWith('.touchai')) {
        if (mode !== 'full') return Promise.reject(new Error('DATABASE_BACKUP_ARCHIVE_REQUIRED'));
        return miniapps.exportBackup(targetPath);
    }
    return database.exportBackup(targetPath, mode, operationId);
};

export const backupScope = (
    sourcePath: string,
    operationId?: string
): Promise<DatabaseImportMode> =>
    sourcePath.toLowerCase().endsWith('.touchai')
        ? Promise.resolve('full')
        : database.backupScope(sourcePath, operationId);

export const importBackup = (
    sourcePath: string,
    mode: DatabaseImportMode,
    operationId?: string
): Promise<void> =>
    sourcePath.toLowerCase().endsWith('.touchai')
        ? miniapps.importBackup({ sourcePath, mode })
        : database.importBackup({ sourcePath, mode }, operationId);
