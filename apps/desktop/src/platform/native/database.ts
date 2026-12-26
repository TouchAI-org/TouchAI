// Copyright (c) 2026. 千诚. Licensed under GPL v3.

import { invoke } from './invoke';

type SqlValue = string | number | boolean | null | Uint8Array;

export type DatabaseQueryMethod = 'run' | 'all' | 'get' | 'values';
export type DatabaseTransactionBehavior = 'deferred' | 'immediate' | 'exclusive';
import type { ImportMode as DatabaseImportMode } from '@/contracts/backup';
export type {
    BackupSelection as DatabaseBackupSelection,
    ImportMode as DatabaseImportMode,
} from '@/contracts/backup';

export interface DatabaseQueryRequest {
    sql: string;
    params?: SqlValue[];
    method: DatabaseQueryMethod;
}

export interface DatabaseQueryResponse {
    rows: Array<Record<string, unknown>>;
    rowsAffected: number;
    lastInsertId: number | null;
}

export interface DatabaseImportRequest {
    sourcePath: string;
    mode: DatabaseImportMode;
}

export const database = {
    query(request: DatabaseQueryRequest): Promise<DatabaseQueryResponse> {
        return invoke('database_query', { request });
    },

    batch(
        requests: DatabaseQueryRequest[],
        options?: { atomic: boolean }
    ): Promise<DatabaseQueryResponse[]> {
        return invoke('database_batch', { requests, ...options });
    },

    txBegin(behavior?: DatabaseTransactionBehavior): Promise<string> {
        return invoke('database_tx_begin', { behavior });
    },

    txQuery(txId: string, request: DatabaseQueryRequest): Promise<DatabaseQueryResponse> {
        return invoke('database_tx_query', { txId, request });
    },

    txBatch(txId: string, requests: DatabaseQueryRequest[]): Promise<DatabaseQueryResponse[]> {
        return invoke('database_tx_batch', { txId, requests });
    },

    txCommit(txId: string): Promise<void> {
        return invoke('database_tx_commit', { txId });
    },

    txRollback(txId: string): Promise<void> {
        return invoke('database_tx_rollback', { txId });
    },

    exportBackup(
        targetPath: string,
        mode: DatabaseImportMode = 'full',
        operationId?: string
    ): Promise<void> {
        return invoke('database_export_backup', {
            targetPath,
            mode,
            ...(operationId ? { operationId } : {}),
        });
    },

    backupScope(sourcePath: string, operationId?: string): Promise<DatabaseImportMode> {
        return invoke('database_backup_scope', {
            sourcePath,
            ...(operationId ? { operationId } : {}),
        });
    },

    importBackup(request: DatabaseImportRequest, operationId?: string): Promise<void> {
        return invoke('database_import_backup', {
            request,
            ...(operationId ? { operationId } : {}),
        });
    },
} as const;
