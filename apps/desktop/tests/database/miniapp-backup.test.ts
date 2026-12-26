import { createSettingsPanelFixture } from '@tests/utils/settingsPanel';
import { afterEach, beforeEach, expect, it } from 'vitest';
let fixture: Awaited<ReturnType<typeof createSettingsPanelFixture>>;
let databaseBackup: NonNullable<typeof fixture.client.dataManagement>;
beforeEach(async () => {
    fixture = await createSettingsPanelFixture();
    databaseBackup = fixture.client.dataManagement!;
});
afterEach(async () => {
    await fixture.dispose();
});
import { setLocale } from '@/i18n';

import { getLastTauriInvokeCall, getTauriInvokeCalls, mockTauriCommand } from '../utils/tauri';

it('user given a complete backup destination when exporting then includes Miniapps while legacy database export remains available', async () => {
    mockTauriCommand('plugin:dialog|save', 'C:/backups/all.touchai');
    await databaseBackup.exportDatabase();
    expect(getLastTauriInvokeCall('miniapp_export_backup')?.payload).toEqual({
        targetPath: 'C:/backups/all.touchai',
    });
    expect(getTauriInvokeCalls('database_export_backup')).toHaveLength(0);
    mockTauriCommand('plugin:dialog|save', 'C:/backups/legacy.db');
    await databaseBackup.exportDatabase();
    expect(getLastTauriInvokeCall('database_export_backup')?.payload).toMatchObject({
        targetPath: 'C:/backups/legacy.db',
        mode: 'full',
        operationId: expect.any(String),
    });
});

it('user given a complete backup when importing conversations then preserves the selected merge mode and reports failed app restore', async () => {
    setLocale('en-US');
    mockTauriCommand('plugin:dialog|open', 'C:/backups/all.touchai');
    await expect(databaseBackup.importDatabase('chat_only')).resolves.toBe(true);
    expect(getLastTauriInvokeCall('miniapp_import_backup')?.payload).toEqual({
        request: { sourcePath: 'C:/backups/all.touchai', mode: 'chat_only' },
    });
    mockTauriCommand('miniapp_import_backup', () => {
        throw new Error('BACKUP_CONFLICT');
    });
    await expect(databaseBackup.importDatabase('full')).rejects.toMatchObject({
        code: 'BACKUP_CONFLICT',
        message:
            'Existing Miniapp data differs from this backup. It has been preserved. Restore into a separate data directory.',
    });
    expect(getTauriInvokeCalls('database_import_backup')).toHaveLength(0);
});

it('user given an interrupted backup when exporting then sees recovery guidance without internal paths', async () => {
    setLocale('zh-CN');
    mockTauriCommand('plugin:dialog|save', 'C:/backups/all.touchai');
    mockTauriCommand('miniapp_export_backup', () => {
        throw 'BACKUP_EXPORT_UNCERTAIN';
    });
    await expect(databaseBackup.exportDatabase()).rejects.toMatchObject({
        code: 'BACKUP_EXPORT_UNCERTAIN',
        message: '备份文件可能未写完，请保留原始数据并换一个文件名重新导出。',
    });
});
