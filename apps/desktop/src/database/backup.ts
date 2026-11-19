// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import type { DatabaseImportMode } from '@/platform/native/database';
import { database } from '@/platform/native/database';

/** Native owns backup consistency, import transactions and analytics scrubbing. */
export const exportBackup = (
    targetPath: string,
    mode: DatabaseImportMode = 'full',
    operationId?: string
): Promise<void> => database.exportBackup(targetPath, mode, operationId);
export const backupScope = (
    sourcePath: string,
    operationId?: string
): Promise<DatabaseImportMode> => database.backupScope(sourcePath, operationId);
export const importBackup = (
    sourcePath: string,
    mode: DatabaseImportMode,
    operationId?: string
): Promise<void> => database.importBackup({ sourcePath, mode }, operationId);
