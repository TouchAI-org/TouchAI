import { type MessageKey, t } from '@/i18n';

const messages: Record<string, MessageKey> = {
    storage_busy: 'settings.storage.errors.busy',
    storage_scan_incomplete: 'settings.storage.errors.scanIncomplete',
    storage_invalid_path: 'settings.storage.errors.invalidPath',
    storage_insufficient_space: 'settings.storage.errors.insufficientSpace',
    storage_io_failed: 'settings.storage.errors.ioFailed',
    storage_corrupt_attachment: 'settings.storage.errors.corruptAttachment',
    storage_settings_protected: 'settings.storage.errors.settingsProtected',
    storage_system_skills_protected: 'settings.storage.errors.systemSkillsProtected',
    storage_move_overlap: 'settings.storage.location.overlap',
    storage_move_not_empty: 'settings.storage.location.notEmpty',
    storage_move_source_missing: 'settings.storage.location.sourceMissing',
    storage_move_cleanup_pending: 'settings.storage.location.cleanupPending',
    storage_operation_interrupted: 'settings.dataOperation.interrupted',
    storage_operation_cancelled: 'settings.dataOperation.cancelled',
    DATABASE_BACKUP_COMMITTED: 'database.backup.importCleanupPending',
    DATABASE_BACKUP_ARCHIVE_REQUIRED: 'database.backup.archiveRequired',
    DATABASE_BACKUP_SCOPE_UNAVAILABLE: 'database.backup.scopeUnavailable',
    DATABASE_IMPORT_USAGE_CONFLICT: 'database.backup.usageConflict',
    DATA_MANAGEMENT_UNCONFIRMED: 'settings.dataOperation.unconfirmed',
};

export function storageErrorKey(error: unknown, fallback: MessageKey): MessageKey {
    const code =
        typeof error === 'object' && error !== null && 'code' in error
            ? String(error.code)
            : error instanceof Error
              ? error.message
              : typeof error === 'string'
                ? error
                : '';
    return messages[code] ?? fallback;
}

export function storageErrorMessage(
    error: unknown,
    fallback: MessageKey = 'settings.storage.errors.ioFailed'
) {
    return t(storageErrorKey(error, fallback));
}
