<script setup lang="ts">
    import SettingsRow from '@components/SettingsRow.vue';
    import StatusDialog from '@components/StatusDialog.vue';
    import { Button } from '@components/ui/button';
    import { Switch } from '@components/ui/switch';
    import { useConfirm } from '@composables/useConfirm';
    import { computed, onMounted, onUnmounted, ref, watch } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import {
        type DiagnosticBundlePreview,
        useDiagnosticsAdminApi,
    } from '@/app/api/windows/presentation';
    import { type MessageKey, t } from '@/i18n';

    defineOptions({
        name: 'SettingsDiagnosticsSection',
    });
    const props = defineProps<{ refreshToken?: number }>();

    const diagnostics = useDiagnosticsAdminApi();
    const feedback = ref<{ message: MessageKey; status: 'success' | 'error' } | null>(null);
    const { confirm } = useConfirm();
    const enabled = ref(false);
    const expiresAtMs = ref(0);
    const nowMs = ref(Date.now());
    const preview = ref<DiagnosticBundlePreview | null>(null);
    const exporting = ref(false);
    let timer: ReturnType<typeof setInterval> | null = null;
    let unmounted = false;

    const crashCount = computed(
        () => preview.value?.files.filter((file) => file.name.startsWith('crashes/')).length ?? 0
    );
    const remaining = computed(() => {
        const seconds = Math.max(0, Math.ceil((expiresAtMs.value - nowMs.value) / 1000));
        const minutes = Math.floor(seconds / 60);
        return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
    });

    async function refreshPreview() {
        preview.value = await diagnostics.preview();
    }

    async function loadStatus() {
        try {
            const status = await diagnostics.readStatus();
            enabled.value = status.enabled;
            expiresAtMs.value = status.expiresAtMs;
            await refreshPreview();
        } catch (error) {
            log.error('[Diagnostics] Failed to load diagnostics status:', error);
        }
    }

    watch(
        () => props.refreshToken,
        () => void loadStatus()
    );

    async function toggleDiagnosticMode(nextEnabled: boolean) {
        enabled.value = nextEnabled;
        try {
            const status = await diagnostics.setEnabled(nextEnabled);
            enabled.value = status.enabled;
            expiresAtMs.value = status.expiresAtMs;
            nowMs.value = Date.now();
        } catch (error) {
            enabled.value = !nextEnabled;
            log.error('[Diagnostics] Failed to change diagnostic mode:', error);
            if (!unmounted)
                feedback.value = { message: 'settings.diagnostics.modeFailed', status: 'error' };
        }
    }

    async function exportDiagnostics() {
        exporting.value = true;
        try {
            const current = await diagnostics.preview();
            preview.value = current;
            const confirmed = await confirm({
                title: t('settings.diagnostics.exportTitle'),
                message: t('settings.diagnostics.exportConfirm', {
                    count: current.files.length,
                    size: Math.ceil(current.totalBytes / 1024),
                }),
                type: 'info',
            });
            if (!confirmed) return;

            if (!(await diagnostics.exportWithPicker())) return;
            if (!unmounted)
                feedback.value = {
                    message: 'settings.diagnostics.exportSuccess',
                    status: 'success',
                };
        } catch (error) {
            log.error('[Diagnostics] Failed to export bundle:', error);
            if (!unmounted)
                feedback.value = { message: 'settings.diagnostics.exportFailed', status: 'error' };
        } finally {
            exporting.value = false;
        }
    }

    onMounted(async () => {
        await loadStatus();
        // 加载状态期间可能已经切走页面，此时再建 interval 就没人清理了。
        if (unmounted) return;
        timer = setInterval(() => {
            nowMs.value = Date.now();
            if (expiresAtMs.value > 0 && nowMs.value >= expiresAtMs.value) {
                enabled.value = false;
                expiresAtMs.value = 0;
            }
        }, 1000);
    });

    onUnmounted(() => {
        unmounted = true;
        if (timer) clearInterval(timer);
    });
</script>

<template>
    <section class="space-y-4" data-settings-search-target="diagnostics">
        <h2 class="settings-section-title">{{ t('settings.diagnostics.title') }}</h2>
        <p v-if="preview?.logDirectoryFallback" class="settings-section-description">
            {{ t('settings.diagnostics.logFallback') }}
        </p>

        <div class="settings-row-group divide-y divide-border-subtle">
            <SettingsRow
                data-settings-search-target="diagnostic-mode"
                control-width="auto"
                :label="t('settings.diagnostics.diagnosticMode')"
            >
                <div class="ml-auto flex items-center gap-3">
                    <span v-if="enabled" class="text-xs text-text-tertiary">
                        {{
                            t('settings.diagnostics.remaining', {
                                time: remaining,
                            })
                        }}
                    </span>
                    <Switch
                        size="lg"
                        :model-value="enabled"
                        @update:model-value="toggleDiagnosticMode"
                    />
                </div>
            </SettingsRow>

            <SettingsRow
                data-settings-search-target="diagnostic-export"
                control-width="auto"
                :label="t('settings.diagnostics.exportBundle')"
            >
                <Button
                    variant="outline-neutral"
                    class="ml-auto"
                    data-testid="settings-diagnostics-export"
                    :disabled="exporting"
                    @click="exportDiagnostics"
                >
                    {{
                        exporting
                            ? t('settings.diagnostics.exporting')
                            : t('settings.diagnostics.exportBundle')
                    }}
                </Button>
            </SettingsRow>

            <SettingsRow
                v-if="crashCount > 0"
                data-settings-search-target="diagnostic-crashes"
                control-width="auto"
                :label="t('settings.diagnostics.crashRecords')"
            >
                <div class="ml-auto flex items-center gap-3">
                    <span class="text-xs text-text-tertiary">
                        {{ t('settings.diagnostics.crashRecordsCount', { count: crashCount }) }}
                    </span>
                </div>
            </SettingsRow>
        </div>
        <StatusDialog
            v-if="feedback"
            :title="t('settings.diagnostics.title')"
            :message="t(feedback.message)"
            :status="feedback.status"
            dismissible
            :action-label="t('window.close')"
            @action="feedback = null"
            @dismiss="feedback = null"
        />
    </section>
</template>
