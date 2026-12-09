<script setup lang="ts">
    import StatusDialog from '@components/StatusDialog.vue';
    import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import {
        type DataOperationStatus,
        isDataOperationBusy,
        useStorageApi,
    } from '@/app/api/settings/storage';
    import type { StorageCleanupResult } from '@/contracts/storage';
    import { getLocale, type MessageKey, t } from '@/i18n';

    import CleanupResultDetails from './CleanupResultDetails.vue';
    import { storageErrorMessage } from './storageFeedback';

    const emit = defineEmits<{ change: [status: DataOperationStatus | null]; finished: [] }>();
    const props = defineProps<{ restartFailed?: boolean }>();
    const api = useStorageApi();
    const status = ref<DataOperationStatus | null>(null);
    const actionBusy = ref(false);
    const actionFailed = ref(false);
    let disposed = false;
    let observing = false;
    let observation = 0;
    let stop: (() => void) | undefined;
    let terminalId: string | undefined;
    const working = computed(
        () => status.value?.state === 'running' || status.value?.state === 'cancelling'
    );
    const restartRequired = computed(() => status.value?.state === 'restart_required');
    const titles: Record<DataOperationStatus['kind'], MessageKey> = {
        export: 'settings.dataManagement.exporting',
        import: 'settings.dataManagement.importing',
        cleanup: 'settings.storage.selection.title',
        move: 'settings.storage.location.move',
        inspect: 'settings.dataOperation.inspect',
    };
    const phases: Record<string, MessageKey> = {
        preparing: 'settings.dataOperation.preparing',
        inspecting: 'settings.dataOperation.inspect',
        snapshot: 'settings.dataOperation.snapshot',
        copying: 'settings.dataOperation.copying',
        compressing: 'settings.dataOperation.compressing',
        publishing: 'settings.dataOperation.publishing',
        validating: 'settings.dataOperation.validating',
        extracting: 'settings.dataOperation.extracting',
        restoring: 'settings.dataOperation.restoring',
        scanning: 'settings.storage.scanning',
        deleting: 'settings.dataOperation.deleting',
        compacting: 'settings.dataOperation.compacting',
        refreshing: 'settings.dataOperation.refreshing',
        ready: 'settings.dataOperation.restart',
    };
    const title = computed(() => {
        if (!status.value) return '';
        if (working.value) return t(titles[status.value.kind]);
        const names: Record<DataOperationStatus['kind'], MessageKey> = {
            export: 'settings.dataManagement.exportSettings',
            import: 'settings.dataManagement.importSettings',
            cleanup: 'settings.storage.selection.title',
            move: 'settings.storage.location.move',
            inspect: 'settings.backup.scope.readTitle',
        };
        return t(names[status.value.kind]);
    });
    const message = computed(() => {
        if (actionFailed.value || (props.restartFailed && restartRequired.value))
            return t(
                restartRequired.value
                    ? 'settings.dataOperation.restartFailed'
                    : 'settings.dataOperation.actionFailed'
            );
        if (!status.value) return '';
        if (status.value.state === 'cancelling') return t('settings.dataOperation.cancelling');
        if (working.value)
            return t(phases[status.value.phase] ?? 'settings.dataOperation.preparing');
        if (restartRequired.value)
            return t(
                status.value.error
                    ? 'database.backup.importCleanupPending'
                    : 'settings.dataOperation.restart'
            );
        if (status.value.error) {
            return storageErrorMessage(status.value.error, 'settings.dataOperation.failed');
        }
        if (status.value.kind === 'cleanup' && status.value.state === 'succeeded' && detail.value)
            return detail.value;
        const messages: Record<string, MessageKey> = {
            succeeded: 'settings.dataOperation.completed',
            partial: 'settings.dataOperation.partial',
            failed: 'settings.dataOperation.failed',
            cancelled: 'settings.dataOperation.cancelled',
            interrupted: 'settings.dataOperation.interrupted',
        };
        return t(messages[status.value.state] ?? 'settings.dataOperation.failed');
    });
    const progress = computed(() =>
        working.value && status.value?.total
            ? Math.min(100, (status.value.completed / status.value.total) * 100)
            : undefined
    );
    function bytes(value: number) {
        const index = Math.min(4, Math.max(0, Math.floor(Math.log2(value || 1) / 10)));
        return `${new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 1 }).format(value / 1024 ** index)} ${['B', 'KB', 'MB', 'GB', 'TB'][index]}`;
    }
    const detail = computed(() => {
        if (!status.value) return '';
        if (working.value && status.value.completed > 0) {
            if (status.value.phase === 'deleting')
                return t('settings.dataOperation.items', { count: status.value.completed });
            return status.value.total
                ? `${bytes(status.value.completed)} / ${bytes(status.value.total)}`
                : bytes(status.value.completed);
        }
        if (
            status.value.kind === 'cleanup' &&
            status.value.result &&
            typeof status.value.result === 'object'
        ) {
            const result = status.value.result as Record<string, unknown>;
            if (typeof result.removedFiles === 'number' && typeof result.releasedBytes === 'number')
                return t('settings.dataOperation.cleanupResult', {
                    count: result.removedFiles,
                    bytes: bytes(result.releasedBytes),
                });
        }
        return '';
    });
    const cleanupResult = computed(() =>
        status.value?.kind === 'cleanup' &&
        status.value.result &&
        typeof status.value.result === 'object'
            ? (status.value.result as Partial<StorageCleanupResult>)
            : undefined
    );
    const appearance = computed(() =>
        working.value
            ? 'loading'
            : status.value?.state === 'failed'
              ? 'error'
              : status.value?.state === 'interrupted' ||
                  status.value?.state === 'partial' ||
                  actionFailed.value
                ? 'warning'
                : 'success'
    );
    const cancelLabel = computed(() =>
        status.value?.cancellable
            ? t('common.cancel')
            : restartRequired.value && status.value?.kind === 'move'
              ? t('settings.dataOperation.cancelMove')
              : undefined
    );
    const actionLabel = computed(() =>
        working.value
            ? undefined
            : restartRequired.value
              ? t('settings.storage.selection.restart')
              : t('window.close')
    );

    async function act(cancel: boolean) {
        if (!status.value || actionBusy.value) return;
        const actionId = status.value.id;
        actionBusy.value = true;
        actionFailed.value = false;
        try {
            if (cancel) {
                if (restartRequired.value && status.value.kind === 'move') await api.cancelMove();
                else await api.cancelOperation(status.value.id);
            } else if (restartRequired.value) await api.relaunch();
            else {
                await api.acknowledgeOperation(actionId);
                if (!disposed && status.value?.id === actionId) {
                    status.value = null;
                    emit('change', null);
                }
            }
        } catch (error) {
            log.error('[DataManagement] Operation action failed', error);
            if (!disposed) actionFailed.value = true;
        } finally {
            if (!disposed) actionBusy.value = false;
        }
    }
    async function startObserving() {
        if (disposed || observing) return;
        observing = true;
        const currentObservation = ++observation;
        try {
            const unlisten = await api.observeOperation((next) => {
                if (disposed || !observing || observation !== currentObservation) return;
                if (next?.kind === 'inspect' && next.state === 'succeeded') {
                    status.value = null;
                    emit('change', null);
                    return;
                }
                if (next?.id !== status.value?.id) actionFailed.value = false;
                status.value = next;
                emit('change', next);
                if (next && !working.value && terminalId !== `${next.id}:${next.state}`) {
                    terminalId = `${next.id}:${next.state}`;
                    emit('finished');
                }
            });
            if (disposed || !observing || observation !== currentObservation) unlisten();
            else stop = unlisten;
        } catch (error) {
            if (observation === currentObservation) observing = false;
            log.error('[DataManagement] Operation status unavailable', error);
        }
    }
    function stopObserving() {
        observing = false;
        observation++;
        stop?.();
        stop = undefined;
        status.value = null;
        emit('change', null);
    }
    onMounted(startObserving);
    onActivated(startObserving);
    onDeactivated(stopObserving);
    onBeforeUnmount(() => {
        disposed = true;
        stopObserving();
    });
</script>

<template>
    <StatusDialog
        v-if="status"
        :title="title"
        :message="message"
        :detail="detail === message ? undefined : detail"
        :progress="progress"
        :status="appearance"
        :dismissible="!isDataOperationBusy(status)"
        :cancel-label="cancelLabel"
        :action-label="actionLabel"
        :action-disabled="actionBusy"
        @cancel="act(true)"
        @action="act(false)"
        @dismiss="act(false)"
    >
        <CleanupResultDetails v-if="cleanupResult" :result="cleanupResult" :format-bytes="bytes" />
    </StatusDialog>
</template>
