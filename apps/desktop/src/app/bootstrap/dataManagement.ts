import { z } from 'zod';

import { describeBackupFailure } from '@/app/api/settings/dataManagement';
import type {
    DataManagementApi,
    DataManagementHost,
    ImportMode,
} from '@/app/workflows/data-management/contracts';
import {
    DataManagementError,
    dataManagementErrorCodes,
} from '@/app/workflows/data-management/contracts';
import { STORAGE_PARTS } from '@/contracts/storage';
import { t } from '@/i18n';
import { open, save } from '@/platform/files/dialogs';
import { dataOperations } from '@/platform/native/dataOperations';
import { emitWindowEvent, listenWindowEvent } from '@/platform/windows/events';
import { relaunch } from '@/platform/windows/process';
import { awaitAbortable, combineAbortSignals } from '@/utils/abort';

const REQUEST = 'data-management:request';
const REPLY = 'data-management:reply';
const TIMEOUT = 60_000;
const path = z.string().min(1).max(32_768);
const category = z.enum([
    'attachments',
    'clipboard',
    'thumbnails',
    'temporary',
    'recordings',
    'logs',
    'database',
    'assets',
    'browser',
]);
const range = z.union([z.literal(7), z.literal(30), z.literal(90)]);
const part = z.enum(STORAGE_PARTS);
const ageRanges = z
    .array(z.enum(['last_7_days', 'days_7_to_30', 'days_30_to_90', 'older_than_90']))
    .min(1)
    .max(4);
const itemIds = z.array(z.string().min(1).max(80)).min(1).max(100_000);
const selectionSchema = z.strictObject({
    unused: z.boolean(),
    categories: z.array(category).max(9),
    unusedScopes: z.partialRecord(category, z.array(part).max(STORAGE_PARTS.length)).optional(),
    olderThanDays: z.partialRecord(category, range).optional(),
    parts: z.partialRecord(category, z.array(part).min(1).max(STORAGE_PARTS.length)).optional(),
    ageRanges: z.partialRecord(category, ageRanges).optional(),
    partAgeRanges: z.partialRecord(part, ageRanges).optional(),
    items: z.partialRecord(part, itemIds).optional(),
    excludedItems: z.partialRecord(part, itemIds).optional(),
    itemPeriods: z
        .partialRecord(
            part,
            z
                .array(
                    z.strictObject({
                        start: z.number().int().nonnegative().max(8_640_000_000_000),
                        end: z.number().int().nonnegative().max(8_640_000_000_000).nullable(),
                    })
                )
                .min(1)
                .max(120)
        )
        .optional(),
    history: z.enum(['sessions', 'messages', 'turns']).optional(),
    logScope: z.enum(['activity', 'crashes']).optional(),
});
const bytes = z.number().nonnegative();
const cleanupSchema = z.strictObject({
    removedFiles: z.number().int().nonnegative(),
    releasedBytes: bytes,
    pendingBytes: bytes,
    failedFiles: z.number().int().nonnegative(),
    failures: z.array(z.strictObject({ path: z.string(), code: z.string() })),
    summary: z.strictObject({
        categories: z.array(
            z.strictObject({
                id: category,
                bytes,
                logicalBytes: bytes.optional(),
                sharedBytes: bytes.optional(),
                unusedBytes: bytes.optional(),
                reclaimableBytes: bytes,
                fileCount: z.number().int().nonnegative(),
                unusedFileCount: z.number().int().nonnegative().optional(),
                olderThanDays: z.partialRecord(z.enum(['7', '30', '90']), bytes).optional(),
                parts: z
                    .array(
                        z.strictObject({
                            id: part,
                            parent: part.optional(),
                            bytes,
                            logicalBytes: bytes.optional(),
                            sharedBytes: bytes.optional(),
                            unusedBytes: bytes.optional(),
                            reclaimableBytes: bytes,
                            fileCount: z.number().int().nonnegative(),
                            unusedFileCount: z.number().int().nonnegative().optional(),
                            olderThanDays: z
                                .partialRecord(z.enum(['7', '30', '90']), bytes)
                                .optional(),
                        })
                    )
                    .optional(),
            })
        ),
        totalBytes: bytes,
        reclaimableBytes: bytes,
        databaseFreeBytes: bytes,
        warnings: z.array(z.string()),
        busy: z.boolean(),
    }),
    restartRequired: z.boolean().optional(),
});
const modeSchema = z.union([
    z.enum(['full', 'chat_only', 'settings_only']),
    z.strictObject({
        selected: z
            .strictObject({
                preferences: z.boolean(),
                models: z.boolean(),
                tools: z.boolean(),
                mcp: z.boolean(),
                browser: z.boolean(),
                webSearch: z.boolean(),
                computerUse: z.boolean(),
                conversations: z.boolean(),
                searchHistory: z.boolean(),
            })
            .refine((selection) => Object.values(selection).some(Boolean)),
    }),
]);
const commandSchema = z.discriminatedUnion('operation', [
    z.strictObject({ operation: z.literal('cleanup'), selection: selectionSchema }),
    z.strictObject({ operation: z.literal('stats') }),
    z.strictObject({
        operation: z.literal('clear'),
        category: z.enum(['sessions', 'messages', 'sessionTurns']),
    }),
    z.strictObject({ operation: z.literal('scope'), sourcePath: path }),
    z.strictObject({
        operation: z.literal('export'),
        targetPath: path,
        mode: modeSchema.default('full'),
    }),
    z.strictObject({
        operation: z.literal('import'),
        sourcePath: path,
        mode: modeSchema,
    }),
]);
type Command = z.infer<typeof commandSchema>;
const requestSchema = z.strictObject({
    requestId: z.uuid(),
    createdAt: z.number().int().nonnegative(),
    from: z.literal('settings'),
    command: commandSchema,
});
const statsSchema = z.strictObject({
    sessions: z.number().int().nonnegative(),
    messages: z.number().int().nonnegative(),
    sessionTurns: z.number().int().nonnegative(),
});
const resultSchema = z.union([statsSchema, modeSchema, cleanupSchema, z.null()]);
const replySchema = z.discriminatedUnion('ok', [
    z.strictObject({ requestId: z.uuid(), ok: z.literal(true), result: resultSchema }),
    z.strictObject({
        requestId: z.uuid(),
        ok: z.literal(false),
        code: z.enum(dataManagementErrorCodes),
    }),
]);
type Reply = z.infer<typeof replySchema>;

function archiveFilters(mode: ImportMode) {
    const filters = [
        {
            name: t(
                mode === 'full'
                    ? 'database.backup.dialog.fullFilterName'
                    : 'database.backup.dialog.archiveFilterName'
            ),
            extensions: ['zip'],
        },
    ];
    if (mode === 'full') {
        filters.unshift({ name: t('miniapp.backup.filter'), extensions: ['touchai'] });
        filters.push({ name: t('database.backup.dialog.filterName'), extensions: ['db'] });
    }
    return filters;
}

function chooseImportFile() {
    return open({
        filters: archiveFilters('full'),
        title: t('database.backup.dialog.importTitle'),
        multiple: false,
        directory: false,
    });
}

/** Directed settings commands; an unknown effect is never automatically retried. */
export function createDataManagementWindow(input: {
    label: string | null;
    signal: AbortSignal;
    owner?(signal: AbortSignal): Promise<DataManagementHost>;
    warn(code: string): void;
}) {
    let disposed = input.signal.aborted;
    let stop: (() => void) | undefined;
    let running = 0;
    const pending = new Map<string, (reply: Reply) => void>();
    const served = new Map<
        string,
        { command: string; completion: Promise<Reply>; expiresAt: number; settled: boolean }
    >();
    const unavailable = () => new DataManagementError('DATA_MANAGEMENT_UNAVAILABLE');
    const unconfirmed = () => new DataManagementError('DATA_MANAGEMENT_UNCONFIRMED');
    const failed = (requestId: string, error: DataManagementError): Reply => ({
        requestId,
        ok: false,
        code: error.code,
    });
    const warn = () => {
        try {
            input.warn('DATA_MANAGEMENT_UNCONFIRMED');
        } catch {
            /* Passive diagnostics. */
        }
    };
    async function run(command: Command, expiresAt: number, operationId: string) {
        if (disposed || !input.owner || running >= 16) throw unavailable();
        const deadline = new AbortController();
        const timer = setTimeout(
            () => deadline.abort(unconfirmed()),
            Math.max(0, expiresAt - Date.now())
        );
        const combined = combineAbortSignals([input.signal, deadline.signal]);
        running++;
        try {
            return await awaitAbortable(async () => {
                const owner = await input.owner!(combined.signal);
                combined.signal.throwIfAborted();
                clearTimeout(timer);
                if (command.operation === 'cleanup')
                    return cleanupSchema.parse(
                        await owner.cleanupSelected(command.selection, operationId)
                    );
                if (command.operation === 'stats') return statsSchema.parse(await owner.stats());
                if (command.operation === 'scope')
                    return modeSchema.parse(
                        await owner.backupScope(command.sourcePath, operationId)
                    );
                if (command.operation === 'clear') await owner.clear(command.category);
                else if (command.operation === 'export')
                    await owner.exportBackup(command.targetPath, command.mode, operationId);
                else await owner.importBackup(command.sourcePath, command.mode, operationId);
                return null;
            }, combined.signal);
        } catch (error) {
            if (error instanceof DataManagementError) throw error;
            const code = error instanceof Error ? error.message : error;
            const parsed = z.enum(dataManagementErrorCodes).safeParse(code);
            if (parsed.success) throw new DataManagementError(parsed.data);
            throw unconfirmed();
        } finally {
            running--;
            combined.dispose();
            clearTimeout(timer);
        }
    }
    async function serve(payload: unknown) {
        const parsed = requestSchema.safeParse(payload);
        if (!parsed.success || disposed) return;
        const request = parsed.data;
        const now = Date.now();
        if (request.createdAt > now || now - request.createdAt >= TIMEOUT) return;
        for (const [id, entry] of served)
            if (entry.settled && entry.expiresAt <= now) served.delete(id);
        const command = JSON.stringify(request.command);
        let entry = served.get(request.requestId);
        if (entry && entry.command !== command) return;
        if (!entry) {
            if (served.size >= 64) {
                await emitWindowEvent(
                    'settings',
                    REPLY,
                    failed(request.requestId, unavailable())
                ).catch(warn);
                return;
            }
            entry = {
                command,
                settled: false,
                expiresAt: request.createdAt + TIMEOUT,
                completion: run(
                    request.command,
                    request.createdAt + TIMEOUT,
                    request.requestId
                ).then(
                    (result): Reply => ({ requestId: request.requestId, ok: true, result }),
                    (error: DataManagementError) => failed(request.requestId, error)
                ),
            };
            served.set(request.requestId, entry);
        }
        const reply = await entry.completion;
        entry.settled = true;
        entry.expiresAt = Date.now() + TIMEOUT;
        if (!disposed) await emitWindowEvent('settings', REPLY, reply).catch(warn);
    }
    const supported = input.label === 'main' || input.label === 'settings';
    const ready = supported
        ? listenWindowEvent(input.label!, input.label === 'main' ? REQUEST : REPLY, (payload) => {
              if (input.label === 'main') {
                  void serve(payload).catch(warn);
                  return;
              }
              const parsed = replySchema.safeParse(payload);
              if (parsed.success) pending.get(parsed.data.requestId)?.(parsed.data);
          }).then((unlisten) => {
              if (disposed) unlisten();
              else stop = unlisten;
          })
        : Promise.resolve();
    void ready.catch(warn);
    function requireSettings() {
        if (disposed || input.label !== 'settings') throw unavailable();
    }
    async function request(command: Command) {
        requireSettings();
        if (!commandSchema.safeParse(command).success || pending.size >= 16) throw unavailable();
        const requestId = crypto.randomUUID();
        const createdAt = Date.now();
        return new Promise<z.infer<typeof resultSchema>>((resolve, reject) => {
            let timer: ReturnType<typeof setTimeout>;
            const finish = (reply: Reply) => {
                if (!pending.delete(requestId)) return;
                clearTimeout(timer);
                if (reply.ok) resolve(reply.result);
                else
                    reject(
                        new DataManagementError(
                            reply.code,
                            describeBackupFailure(reply.code) ?? reply.code
                        )
                    );
            };
            const reconcile = async () => {
                if (!pending.has(requestId)) return;
                try {
                    const status = await dataOperations.status();
                    if (!pending.has(requestId)) return;
                    if (!status || status.id !== requestId) {
                        finish(failed(requestId, unconfirmed()));
                    } else if (status.state === 'running' || status.state === 'cancelling') {
                        timer = setTimeout(() => void reconcile(), 1000);
                    } else if (
                        ['succeeded', 'partial', 'restart_required'].includes(status.state)
                    ) {
                        if (status.error === 'DATABASE_BACKUP_COMMITTED')
                            finish(
                                failed(
                                    requestId,
                                    new DataManagementError('DATABASE_BACKUP_COMMITTED')
                                )
                            );
                        else
                            finish({
                                requestId,
                                ok: true,
                                result: resultSchema.parse(status.result),
                            });
                    } else {
                        const code =
                            status.state === 'cancelled'
                                ? 'storage_operation_cancelled'
                                : status.state === 'interrupted'
                                  ? 'storage_operation_interrupted'
                                  : status.error;
                        finish(
                            failed(
                                requestId,
                                new DataManagementError(
                                    dataManagementErrorCodes.find(
                                        (candidate) => candidate === code
                                    ) ?? 'DATA_MANAGEMENT_UNCONFIRMED'
                                )
                            )
                        );
                    }
                } catch {
                    finish(failed(requestId, unconfirmed()));
                }
            };
            timer = setTimeout(() => void reconcile(), TIMEOUT);
            pending.set(requestId, finish);
            void ready
                .then(async () => {
                    if (pending.has(requestId))
                        await emitWindowEvent('main', REQUEST, {
                            requestId,
                            createdAt,
                            from: 'settings',
                            command,
                        });
                })
                .catch(() => finish(failed(requestId, unavailable())));
        });
    }
    const api = Object.freeze<DataManagementApi>({
        cleanupSelected: async (selection) =>
            cleanupSchema.parse(await request({ operation: 'cleanup', selection })),
        stats: async () => statsSchema.parse(await request({ operation: 'stats' })),
        async clear(category) {
            await request({ operation: 'clear', category });
        },
        async exportDatabase(onProgress, mode = 'full') {
            requireSettings();
            if (!modeSchema.safeParse(mode).success) throw unavailable();
            const prefix =
                typeof mode === 'object'
                    ? 'selected'
                    : { full: 'backup', chat_only: 'data', settings_only: 'settings' }[mode];
            const extension = mode === 'full' ? 'touchai' : 'zip';
            const targetPath = await save({
                defaultPath: `touchai-${prefix}-${Math.floor(Date.now() / 1000)}.${extension}`,
                filters: archiveFilters(mode),
                title: t('database.backup.dialog.exportTitle'),
            });
            requireSettings();
            if (!targetPath) throw new DataManagementError('DATABASE_BACKUP_CANCELLED');
            onProgress?.(t('database.backup.exporting'));
            if (mode !== 'full' && !targetPath.toLowerCase().endsWith('.zip'))
                throw new DataManagementError('DATABASE_BACKUP_ARCHIVE_REQUIRED');
            await request({ operation: 'export', targetPath, mode });
            if (!disposed) onProgress?.(t('database.backup.exportComplete'), 100);
            return targetPath;
        },
        async selectImport() {
            requireSettings();
            const sourcePath = await chooseImportFile();
            requireSettings();
            if (!sourcePath) return null;
            if (typeof sourcePath !== 'string') throw unavailable();
            const normalizedPath = sourcePath.toLowerCase();
            const scope =
                normalizedPath.endsWith('.db') || normalizedPath.endsWith('.touchai')
                    ? 'full'
                    : modeSchema.parse(await request({ operation: 'scope', sourcePath }));
            return { path: sourcePath, scope };
        },
        async importDatabase(mode, onProgress, selectedPath) {
            requireSettings();
            if (!modeSchema.safeParse(mode).success) throw unavailable();
            const sourcePath = selectedPath ?? (await chooseImportFile());
            requireSettings();
            if (!sourcePath) return false;
            if (typeof sourcePath !== 'string') throw unavailable();
            onProgress?.(t('database.backup.importing'));
            await request({ operation: 'import', sourcePath, mode });
            if (!disposed) onProgress?.(t('database.backup.importComplete'), 100);
            return true;
        },
        async relaunch() {
            requireSettings();
            await relaunch();
        },
    });
    function dispose() {
        if (disposed) return;
        disposed = true;
        stop?.();
        stop = undefined;
        for (const [id, finish] of [...pending]) finish(failed(id, unconfirmed()));
        served.clear();
        input.signal.removeEventListener('abort', dispose);
    }
    input.signal.addEventListener('abort', dispose, { once: true });
    return Object.freeze({ api, ready, dispose });
}
