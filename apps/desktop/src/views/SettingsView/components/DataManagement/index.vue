<script setup lang="ts">
    import CustomSelect from '@components/CustomSelect.vue';
    import SettingsRow from '@components/SettingsRow.vue';
    import StatusDialog from '@components/StatusDialog.vue';
    import { Button } from '@components/ui/button';
    import { useStateMachine } from 'reka-ui';
    import { computed, onUnmounted, ref } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import {
        DataManagementError,
        describeBackupFailure,
        type ImportMode,
        isDatabaseBackupCancelledError,
        isDatabaseBackupCommittedError,
        useDataManagementApi,
    } from '@/app/api/settings/dataManagement';
    import { type DataOperationStatus, isDataOperationBusy } from '@/app/api/settings/storage';
    import { type MessageKey, t, tt } from '@/i18n';
    import { useSettingsStore } from '@/stores/settings';

    defineOptions({
        name: 'SettingsDataManagementSection',
    });

    import AnalyticsSection from './components/AnalyticsSection.vue';
    import BackupScopeDialog from './components/BackupScopeDialog.vue';
    import DataLocationRow from './components/DataLocationRow.vue';
    import DiagnosticsSection from './components/DiagnosticsSection.vue';
    import OperationProgress from './components/OperationProgress.vue';
    import { storageErrorMessage } from './components/storageFeedback';
    import StorageSection from './components/StorageSection.vue';

    const databaseBackup = useDataManagementApi();
    const { relaunch } = databaseBackup;

    // Dialog states
    const DIALOG_LIFECYCLE = {
        closed: { open: 'open', dispose: 'disposed' },
        open: { close: 'closing', dispose: 'disposed' },
        closing: { open: 'open', closed: 'closed', dispose: 'disposed' },
        disposed: {},
    } as const;
    const importDialog = useStateMachine('closed', DIALOG_LIFECYCLE);
    const backupAction = ref<'export' | 'import'>('export');
    const selectedImport = ref<Awaited<ReturnType<typeof databaseBackup.selectImport>>>(null);
    const showImportModeDialog = computed({
        get: () => importDialog.state.value === 'open',
        set: (open: boolean) => importDialog.dispatch(open ? 'open' : 'close'),
    });
    const isImportModeDialogMounted = computed(
        () => importDialog.state.value === 'open' || importDialog.state.value === 'closing'
    );

    // Progress Dialog states
    const progressDialog = useStateMachine('closed', DIALOG_LIFECYCLE);
    const showProgressDialog = computed({
        get: () => progressDialog.state.value === 'open',
        set: (open: boolean) => progressDialog.dispatch(open ? 'open' : 'close'),
    });
    const isProgressDialogMounted = computed(
        () => progressDialog.state.value === 'open' || progressDialog.state.value === 'closing'
    );
    const progressTitle = ref('');
    const progressMessage = ref('');
    const progressValue = ref<number>();
    const nativeOperation = ref<DataOperationStatus | null>(null);
    const storageSection = ref<InstanceType<typeof StorageSection>>();
    const restartFailed = ref(false);
    const importCleanupPending = ref(false);
    const progressStatus = ref<'loading' | 'success' | 'warning' | 'error'>('loading');
    const restartCountdown = ref<number | null>(null);

    const isLoading = ref(false);
    const storageBusy = ref(false);
    const locationBusy = ref(false);
    const cleanupVersion = ref(0);
    const dataActionsDisabled = computed(
        () =>
            isLoading.value ||
            storageBusy.value ||
            locationBusy.value ||
            restartCountdown.value !== null ||
            isDataOperationBusy(nativeOperation.value)
    );
    let countdownTimer: ReturnType<typeof setInterval> | null = null;
    let disposed = false;

    const settingsStore = useSettingsStore();

    /** 调用明细保留策略，默认永久（0） */
    const retentionOptions = computed(() =>
        [0, 30, 90, 365].map((days) => ({
            label:
                days === 0
                    ? t('settings.dataManagement.retention.forever')
                    : t('settings.dataManagement.retention.days', { days }),
            value: days,
        }))
    );

    const savingRetention = ref(false);

    async function saveRetention(days: number) {
        savingRetention.value = true;
        try {
            await settingsStore.updateUsageDetailRetentionDays(days);
        } catch (error) {
            log.error('[DataManagement] Failed to save retention setting:', error);
            showFeedback(
                'settings.dataManagement.retention.label',
                t('settings.general.saveSettingsFailed'),
                'error'
            );
        } finally {
            savingRetention.value = false;
        }
    }

    const translateDataManagementMessage = (text: string) => tt(text);

    function showFeedback(
        title: MessageKey,
        message: string,
        status: 'success' | 'warning' | 'error'
    ) {
        if (disposed || nativeOperation.value) return;
        progressTitle.value = t(title);
        progressMessage.value = message;
        progressStatus.value = status;
        progressValue.value = undefined;
        showProgressDialog.value = true;
    }

    onUnmounted(() => {
        disposed = true;
        importDialog.dispatch('dispose');
        progressDialog.dispatch('dispose');
        if (countdownTimer) {
            clearInterval(countdownTimer);
            countdownTimer = null;
        }
        if (restartCountdown.value !== null) {
            void relaunch().catch((error) =>
                log.error('[DataManagement] Imported data requires a restart', error)
            );
        }
    });

    // 更新进度弹窗
    const updateProgress = (message: string, progress?: number) => {
        progressMessage.value = translateDataManagementMessage(message);
        progressValue.value = progress;
    };

    const handleExportSettings = async (mode: ImportMode) => {
        if (disposed || dataActionsDisabled.value) return;
        try {
            isLoading.value = true;
            progressTitle.value = t('settings.dataManagement.exporting');
            progressStatus.value = 'loading';

            const exportedPath = await databaseBackup.exportDatabase((msg, prog) => {
                if (disposed) {
                    if (prog !== 100) throw new DataManagementError('DATABASE_BACKUP_CANCELLED');
                    return;
                }
                if (!showProgressDialog.value) {
                    showProgressDialog.value = true;
                }
                updateProgress(msg, prog);
            }, mode);

            if (disposed) return;
            showProgressDialog.value = false;
            showFeedback('database.backup.exportComplete', exportedPath, 'success');
        } catch (error) {
            log.error('Failed to export settings:', error);
            if (disposed) return;
            showProgressDialog.value = false;

            if (!isDatabaseBackupCancelledError(error)) {
                showFeedback(
                    'settings.dataManagement.exportSettings',
                    describeBackupFailure(error) ??
                        storageErrorMessage(error, 'settings.dataManagement.exportFailed'),
                    'error'
                );
            }
        } finally {
            if (!disposed) isLoading.value = false;
        }
    };

    const chooseBackupScope = async (action: 'export' | 'import') => {
        if (disposed || dataActionsDisabled.value) return;
        backupAction.value = action;
        selectedImport.value = null;
        if (action === 'import') {
            isLoading.value = true;
            try {
                const selection = await databaseBackup.selectImport();
                if (disposed || !selection) return;
                selectedImport.value = selection;
            } catch (error) {
                log.error('Failed to read backup contents', error);
                showFeedback(
                    'settings.backup.scope.readTitle',
                    storageErrorMessage(error, 'settings.backup.scope.readFailed'),
                    'error'
                );
                return;
            } finally {
                if (!disposed) isLoading.value = false;
            }
        }
        showImportModeDialog.value = true;
    };

    const confirmBackupScope = (mode: ImportMode) => {
        if (disposed || dataActionsDisabled.value) return;
        showImportModeDialog.value = false;
        if (backupAction.value === 'export') return handleExportSettings(mode);
        if (selectedImport.value) return handleImportSettings(mode, selectedImport.value.path);
    };

    const handleImportModeDialogClosed = () => {
        importDialog.dispatch('closed');
    };

    const handleProgressDialogClosed = () => {
        progressDialog.dispatch('closed');
    };

    const startRestartCountdown = async () => {
        restartFailed.value = false;
        progressStatus.value = importCleanupPending.value ? 'warning' : 'success';
        progressTitle.value = t('settings.dataManagement.importSuccess');
        progressValue.value = undefined;
        showProgressDialog.value = true;
        restartCountdown.value = 3;
        progressMessage.value = importCleanupPending.value
            ? t('database.backup.importCleanupPending')
            : t('settings.dataManagement.restartCountdown', {
                  seconds: restartCountdown.value,
              });

        countdownTimer = setInterval(() => {
            if (restartCountdown.value !== null && restartCountdown.value > 0) {
                restartCountdown.value--;
                progressMessage.value = importCleanupPending.value
                    ? t('database.backup.importCleanupPending')
                    : t('settings.dataManagement.restartCountdown', {
                          seconds: restartCountdown.value,
                      });
            } else {
                if (countdownTimer) {
                    clearInterval(countdownTimer);
                    countdownTimer = null;
                }
                void relaunch().catch((error) => {
                    log.error('[DataManagement] Imported data requires a manual restart', error);
                    if (!disposed) {
                        restartFailed.value = true;
                        progressStatus.value = 'warning';
                        progressMessage.value = t('settings.dataOperation.restartFailed');
                    }
                });
            }
        }, 1000);
    };

    const finishImportedData = async () => {
        try {
            if (disposed) {
                await relaunch();
            } else {
                await startRestartCountdown();
            }
        } catch (error) {
            log.error('[DataManagement] Imported data requires a manual restart', error);
            if (!disposed) {
                restartFailed.value = true;
                progressStatus.value = 'warning';
                progressMessage.value = t('settings.dataOperation.restartFailed');
            }
        }
    };

    const retryRestart = async () => {
        try {
            await relaunch();
        } catch (error) {
            log.error('[DataManagement] Imported data requires a manual restart', error);
            if (!disposed) {
                restartFailed.value = true;
                progressStatus.value = 'warning';
                progressMessage.value = t('settings.dataOperation.restartFailed');
            }
        }
    };

    const operationChanged = (status: DataOperationStatus | null) => {
        nativeOperation.value = status;
        if (
            status &&
            ['succeeded', 'partial', 'failed', 'cancelled', 'interrupted'].includes(status.state)
        )
            showProgressDialog.value = false;
    };

    const handleImportSettings = async (mode: ImportMode, path: string) => {
        if (disposed || dataActionsDisabled.value) return;

        try {
            isLoading.value = true;
            progressTitle.value = t('settings.dataManagement.importing');
            progressStatus.value = 'loading';
            restartCountdown.value = null;
            importCleanupPending.value = false;

            const result = await databaseBackup.importDatabase(
                mode,
                (msg, prog) => {
                    if (disposed) {
                        if (prog !== 100)
                            throw new DataManagementError('DATABASE_BACKUP_CANCELLED');
                        return;
                    }
                    if (!showProgressDialog.value) {
                        showProgressDialog.value = true;
                    }
                    updateProgress(msg, prog);
                },
                path
            );

            if (!result) {
                showProgressDialog.value = false;
                return;
            }

            await finishImportedData();
        } catch (error) {
            if (isDatabaseBackupCommittedError(error)) {
                importCleanupPending.value = true;
                await finishImportedData();
                return;
            }
            log.error('Failed to import settings:', error);
            if (disposed) return;
            showProgressDialog.value = false;

            if (!isDatabaseBackupCancelledError(error)) {
                showFeedback(
                    'settings.dataManagement.importSettings',
                    describeBackupFailure(error) ??
                        storageErrorMessage(error, 'settings.dataManagement.importFailed'),
                    'error'
                );
            }
        } finally {
            if (!disposed) isLoading.value = false;
        }
    };
</script>

<template>
    <div class="settings-page">
        <div class="settings-section-stack">
            <header class="settings-page-header">
                <h1 class="settings-page-title">{{ t('settings.nav.dataManagement.label') }}</h1>
            </header>

            <StorageSection
                ref="storageSection"
                :disabled="isLoading || locationBusy || isDataOperationBusy(nativeOperation)"
                :operation-active="nativeOperation?.kind === 'cleanup'"
                @busy-change="storageBusy = $event"
                @cleaned="cleanupVersion++"
            >
                <section class="space-y-4">
                    <h2 class="settings-section-title">
                        {{ t('settings.dataManagement.localData') }}
                    </h2>
                    <div class="settings-row-group divide-y divide-border-subtle">
                        <DataLocationRow
                            :operation-active="nativeOperation?.kind === 'move'"
                            :disabled="
                                isLoading || storageBusy || isDataOperationBusy(nativeOperation)
                            "
                            :refresh-token="cleanupVersion"
                            @busy-change="locationBusy = $event"
                        />
                        <SettingsRow
                            data-testid="settings-data-retention-row"
                            data-settings-search-target="data-retention"
                            control-width="180"
                            :label="t('settings.dataManagement.retention.label')"
                            :description="t('settings.dataManagement.retention.description')"
                        >
                            <CustomSelect
                                :model-value="settingsStore.usageDetailRetentionDays"
                                :options="retentionOptions"
                                :disabled="savingRetention || dataActionsDisabled"
                                trigger-test-id="settings-data-retention-trigger"
                                content-test-id="settings-data-retention-options"
                                option-test-id-prefix="settings-data-retention-option-"
                                @update:model-value="saveRetention(Number($event))"
                            />
                        </SettingsRow>
                    </div>
                </section>
            </StorageSection>

            <section class="space-y-4">
                <h2 class="settings-section-title">
                    {{ t('settings.dataManagement.settingsBackup') }}
                </h2>
                <div class="settings-row-group divide-y divide-border-subtle">
                    <SettingsRow
                        data-testid="settings-data-plain-row"
                        data-settings-search-target="export-settings"
                        control-width="auto"
                        :label="t('settings.dataManagement.exportSettings')"
                        :description="t('settings.dataManagement.exportSettingsDescription')"
                    >
                        <Button
                            variant="outline"
                            :disabled="dataActionsDisabled"
                            @click="chooseBackupScope('export')"
                        >
                            {{ t('common.export') }}
                        </Button>
                    </SettingsRow>

                    <SettingsRow
                        data-testid="settings-data-plain-row"
                        data-settings-search-target="import-settings"
                        control-width="auto"
                        :label="t('settings.dataManagement.importSettings')"
                        :description="t('settings.dataManagement.importSettingsDescription')"
                    >
                        <Button
                            variant="outline"
                            :disabled="dataActionsDisabled"
                            @click="chooseBackupScope('import')"
                        >
                            {{ t('common.import') }}
                        </Button>
                    </SettingsRow>
                </div>
            </section>

            <AnalyticsSection />

            <DiagnosticsSection :refresh-token="cleanupVersion" />

            <BackupScopeDialog
                v-if="isImportModeDialogMounted"
                :action="backupAction"
                :available="selectedImport?.scope ?? 'full'"
                :open="showImportModeDialog"
                :is-loading="dataActionsDisabled"
                @close="showImportModeDialog = false"
                @select="confirmBackupScope"
                @closed="handleImportModeDialogClosed"
            />

            <StatusDialog
                v-if="isProgressDialogMounted && !nativeOperation"
                :open="showProgressDialog"
                :title="progressTitle"
                :message="progressMessage"
                :progress="progressValue"
                :status="progressStatus"
                :dismissible="progressStatus !== 'loading' && restartCountdown === null"
                :action-label="
                    restartFailed
                        ? t('settings.storage.selection.restart')
                        : progressStatus !== 'loading' && restartCountdown === null
                          ? t('window.close')
                          : undefined
                "
                @action="restartFailed ? retryRestart() : (showProgressDialog = false)"
                @dismiss="showProgressDialog = false"
                @closed="handleProgressDialogClosed"
            />
            <OperationProgress
                :restart-failed="restartFailed"
                @change="operationChanged"
                @finished="
                    cleanupVersion++;
                    storageSection?.refresh();
                "
            />
        </div>
    </div>
</template>
