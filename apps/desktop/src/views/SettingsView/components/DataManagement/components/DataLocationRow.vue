<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import SettingsRow from '@components/SettingsRow.vue';
    import StatusDialog from '@components/StatusDialog.vue';
    import { Button } from '@components/ui/button';
    import { Input } from '@components/ui/input';
    import { useConfirm } from '@composables/useConfirm';
    import { computed, onMounted, onUnmounted, ref, watch } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import { type DataLocationInfo, useStorageApi } from '@/app/api/settings/storage';
    import { type MessageKey, t } from '@/i18n';

    import { storageErrorKey } from './storageFeedback';

    const props = defineProps<{
        disabled: boolean;
        refreshToken?: number;
        operationActive?: boolean;
    }>();
    const emit = defineEmits<{ busyChange: [busy: boolean] }>();
    const location = ref<DataLocationInfo | null>(null);
    const draftPath = ref('');
    const busy = ref(false);
    const error = ref<MessageKey | null>(null);
    const storageService = useStorageApi();
    const { confirm } = useConfirm();
    let disposed = false;
    const disabled = computed(() => props.disabled || busy.value);
    const pending = computed(() => Boolean(location.value?.pendingPath));
    const currentPath = computed(() =>
        location.value ? displayPath(location.value.currentPath) : ''
    );
    const canMove = computed(
        () =>
            Boolean(draftPath.value.trim()) &&
            draftPath.value.trim() !== currentPath.value &&
            !pending.value
    );

    function displayPath(path: string) {
        return path.replace(/^\\\\\?\\UNC\\/, '\\\\').replace(/^\\\\\?\\/, '');
    }

    function report(cause: unknown) {
        const key = storageErrorKey(cause, 'settings.storage.location.failed');
        log.error('[Storage] Data location operation failed', {
            code: key,
        });
        if (!disposed && !props.operationActive) error.value = key;
    }

    async function load() {
        try {
            const result = await storageService.getLocation();
            if (disposed) return;
            location.value = result;
            draftPath.value = displayPath(result.pendingPath ?? result.currentPath);
            if (result.notice) report(result.notice);
        } catch (cause) {
            report(cause);
        }
    }

    async function restart() {
        try {
            await storageService.relaunch();
        } catch (cause) {
            log.error('[Storage] Data move requires a manual restart', cause);
            if (!disposed && !props.operationActive)
                error.value = 'settings.dataOperation.restartFailed';
        }
    }

    async function pickDestination() {
        if (disabled.value || disposed) return;
        busy.value = true;
        emit('busyChange', true);
        try {
            const picked = await storageService.chooseDestination();
            if (disposed || !picked || Array.isArray(picked)) return;
            draftPath.value = displayPath(picked);
            error.value = null;
        } catch (cause) {
            report(cause);
            draftPath.value = currentPath.value;
        } finally {
            if (!disposed) {
                busy.value = false;
                emit('busyChange', false);
            }
        }
    }

    async function move() {
        if (disabled.value || !canMove.value || disposed) return;
        const destination = draftPath.value.trim();
        busy.value = true;
        emit('busyChange', true);
        try {
            const accepted = await confirm({
                title: t('settings.storage.location.move'),
                message: t('settings.storage.location.confirm'),
                confirmText: t('settings.storage.location.confirmAction'),
                type: 'info',
            });
            if (disposed) return;
            if (!accepted) {
                draftPath.value = currentPath.value;
                return;
            }
            const next = await storageService.scheduleMove(destination);
            if (disposed) return;
            location.value = next;
            draftPath.value = displayPath(next.pendingPath ?? next.currentPath);
            error.value = null;
            await restart();
        } catch (cause) {
            report(cause);
            draftPath.value = currentPath.value;
        } finally {
            if (!disposed) {
                busy.value = false;
                emit('busyChange', false);
            }
        }
    }

    async function cancel() {
        if (disabled.value || disposed) return;
        busy.value = true;
        emit('busyChange', true);
        try {
            const next = await storageService.cancelMove();
            if (!disposed) {
                location.value = next;
                draftPath.value = displayPath(next.currentPath);
                error.value = null;
            }
        } catch (cause) {
            report(cause);
        } finally {
            if (!disposed) {
                busy.value = false;
                emit('busyChange', false);
            }
        }
    }
    onMounted(load);
    watch(() => props.refreshToken, load);
    watch(
        () => props.operationActive,
        (active) => {
            if (active) error.value = null;
        }
    );
    onUnmounted(() => {
        disposed = true;
        emit('busyChange', false);
    });
</script>

<template>
    <SettingsRow
        data-settings-search-target="data-location"
        control-width="320"
        label-as="label"
        label-for="settings-data-location-input"
        :label="t('settings.storage.location.title')"
        :description="t('settings.storage.location.description')"
        control-class="flex items-center gap-2"
    >
        <template #description>
            <p
                v-if="location?.pendingPath"
                class="mt-1 text-caption break-all text-text-secondary"
                role="status"
            >
                {{
                    t('settings.storage.location.pending', {
                        path: displayPath(location.pendingPath),
                    })
                }}
            </p>
        </template>
        <Input
            id="settings-data-location-input"
            v-model="draftPath"
            variant="filled"
            data-testid="settings-data-location-input"
            class="min-w-0 flex-1"
            :title="draftPath"
            :disabled="disabled || pending || !location"
            @keyup.enter="move"
            @blur="move"
        />
        <template v-if="pending">
            <Button variant="outline-neutral" :disabled="disabled" @click="cancel">
                {{ t('common.cancel') }}
            </Button>
            <Button variant="strong" :disabled="disabled" @click="restart">
                {{ t('settings.storage.selection.restart') }}
            </Button>
        </template>
        <Button
            v-if="!pending"
            variant="ghost-neutral"
            class="shrink-0"
            data-testid="settings-data-location-pick"
            :title="t('settings.storage.location.choose')"
            :aria-label="t('settings.storage.location.choose')"
            :disabled="disabled || !location"
            @click="pickDestination"
        >
            <AppIcon name="folder-open" class="size-4" aria-hidden="true" />
        </Button>
    </SettingsRow>
    <StatusDialog
        v-if="error"
        :title="t('settings.storage.location.move')"
        :message="t(error)"
        status="error"
        dismissible
        :action-label="t('window.close')"
        @action="error = null"
        @dismiss="error = null"
    >
        <p
            v-if="location?.previousPath && error === 'settings.storage.location.cleanupPending'"
            class="mt-3 text-caption break-all text-text-secondary select-text"
        >
            {{ displayPath(location.previousPath) }}
        </p>
    </StatusDialog>
</template>
