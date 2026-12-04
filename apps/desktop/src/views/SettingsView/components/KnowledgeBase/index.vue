<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { Button } from '@components/ui/button';
    import { useConfirm } from '@composables/useConfirm';
    import { computed, onMounted, ref } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import type {
        KnowledgeExtensionHostStatus,
        KnowledgeIndexStatus,
        KnowledgeModelStatus,
    } from '@/app/api/settings/knowledge';
    import {
        knowledgeExtensionSettings,
        knowledgeModelSettings,
    } from '@/app/api/settings/knowledge';
    import { type MessageKey, t } from '@/i18n';

    defineOptions({ name: 'SettingsKnowledgeBaseSection' });

    const models = ref<KnowledgeModelStatus[]>([]);
    const indexStatus = ref<KnowledgeIndexStatus | null>(null);
    const extension = ref<KnowledgeExtensionHostStatus | null>(null);
    const extensionBusy = ref(false);
    const cleanupBytes = ref<number | null>(null);
    const { confirm } = useConfirm();
    const loading = ref(true);
    const loaded = ref(false);
    const busyId = ref<string | null>(null);
    const rebuilding = ref(false);
    const cleaning = ref(false);
    const error = ref<string | null>(null);
    const statusError = ref(false);

    const roleLabels = {
        default: t('settings.knowledge.role.default'),
        quality: t('settings.knowledge.role.quality'),
        light: t('settings.knowledge.role.light'),
    } as const;
    const installed = computed(() => models.value.filter((model) => model.installed).length);
    const activeModel = computed(() => models.value.find((model) => model.active) ?? null);
    const hostBusy = computed(() => models.value.some((model) => model.busy));
    const operationPending = computed(
        () => busyId.value !== null || rebuilding.value || cleaning.value || extensionBusy.value
    );
    const modelActionsDisabled = computed(
        () => loading.value || statusError.value || operationPending.value || hostBusy.value
    );

    async function refresh() {
        loading.value = true;
        try {
            const [currentModels, currentExtension, currentCleanupBytes] = await Promise.all([
                knowledgeModelSettings.status(),
                knowledgeExtensionSettings.status(),
                knowledgeModelSettings.cleanupPreview(),
            ]);
            const active = currentModels.find((model) => model.active);
            const currentIndex = active
                ? await knowledgeModelSettings.indexStatus(active.id)
                : null;
            models.value = currentModels;
            extension.value = currentExtension;
            cleanupBytes.value = currentCleanupBytes;
            indexStatus.value = currentIndex;
            statusError.value = false;
            loaded.value = true;
        } catch (cause) {
            statusError.value = true;
            indexStatus.value = null;
            cleanupBytes.value = null;
            log.error('[KnowledgeSettings] Failed to read status:', cause);
        } finally {
            loading.value = false;
        }
    }

    async function run(
        id: string,
        failure: MessageKey | ((cause: unknown) => MessageKey),
        action: () => Promise<unknown>
    ) {
        if (modelActionsDisabled.value) return;
        busyId.value = id;
        error.value = null;
        try {
            await action();
        } catch (cause) {
            error.value = t(typeof failure === 'function' ? failure(cause) : failure);
            log.error('[KnowledgeSettings] Model operation failed:', cause, { modelId: id });
        } finally {
            await refresh();
            busyId.value = null;
        }
    }

    function installFailure(cause: unknown): MessageKey {
        switch (cause instanceof Error ? cause.message : cause) {
            case 'knowledge_model_network_failed':
                return 'settings.knowledge.installNetworkFailed';
            case 'knowledge_model_verification_failed':
                return 'settings.knowledge.installVerificationFailed';
            case 'knowledge_model_storage_full':
                return 'settings.knowledge.installStorageFull';
            case 'knowledge_model_storage_failed':
                return 'settings.knowledge.installStorageFailed';
            default:
                return 'settings.knowledge.installFailed';
        }
    }

    function install(id: string) {
        return run(id, installFailure, () => knowledgeModelSettings.install(id));
    }

    function select(id: string) {
        return run(id, 'settings.knowledge.enableFailed', () => knowledgeModelSettings.select(id));
    }

    function remove(id: string) {
        return run(id, 'settings.knowledge.removeFailed', () => knowledgeModelSettings.remove(id));
    }

    async function rebuild() {
        const active = activeModel.value;
        if (!active || modelActionsDisabled.value) return;
        rebuilding.value = true;
        error.value = null;
        try {
            await knowledgeModelSettings.indexRemove(active.id);
            indexStatus.value = { present: false, chunks: null, builtAt: null, bytes: 0 };
        } catch (cause) {
            error.value = t('settings.knowledge.rebuildFailed');
            log.error('[KnowledgeSettings] Index rebuild failed:', cause);
        } finally {
            await refresh();
            rebuilding.value = false;
        }
    }

    async function registerExtension() {
        if (loading.value || operationPending.value || statusError.value) return;
        extensionBusy.value = true;
        error.value = null;
        try {
            extension.value = await knowledgeExtensionSettings.register();
        } catch (cause) {
            error.value = cause instanceof Error ? cause.message : String(cause);
        } finally {
            extensionBusy.value = false;
        }
    }

    async function unregisterExtension() {
        if (loading.value || operationPending.value || statusError.value) return;
        extensionBusy.value = true;
        error.value = null;
        try {
            extension.value = await knowledgeExtensionSettings.unregister();
        } catch (cause) {
            error.value = cause instanceof Error ? cause.message : String(cause);
        } finally {
            extensionBusy.value = false;
        }
    }

    async function cleanup() {
        if (modelActionsDisabled.value || !cleanupBytes.value) return;
        const confirmed = await confirm({
            title: t('settings.knowledge.cleanupTitle'),
            message: t('settings.knowledge.cleanupConfirm', {
                size: formatBytes(cleanupBytes.value),
            }),
            confirmText: t('settings.knowledge.cleanup'),
            cancelText: t('settings.knowledge.cancel'),
            type: 'warning',
        });
        if (!confirmed || modelActionsDisabled.value) return;
        cleaning.value = true;
        error.value = null;
        try {
            await knowledgeModelSettings.cleanup();
        } catch (cause) {
            error.value = t('settings.knowledge.cleanupFailed');
            log.error('[KnowledgeSettings] Temporary cleanup failed:', cause);
        } finally {
            await refresh();
            cleaning.value = false;
        }
    }

    function formatBytes(bytes: number): string {
        if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
        return `${Math.round(bytes / (1024 * 1024))} MB`;
    }

    const indexLabel = computed(() => {
        const status = indexStatus.value;
        if (!status) return t('settings.knowledge.statusFailed');
        if (!status.present) return t('settings.knowledge.indexMissing');
        if (status.chunks !== null) {
            return t('settings.knowledge.indexReady', { chunks: status.chunks });
        }
        return t('settings.knowledge.indexPresent');
    });

    onMounted(refresh);
</script>

<template>
    <section class="flex flex-col gap-6">
        <header class="flex flex-col gap-1">
            <h2 class="text-title font-semibold text-text-strong">
                {{ t('settings.knowledge.title') }}
            </h2>
            <p class="text-dense text-text-secondary">
                {{ t('settings.knowledge.description') }}
            </p>
        </header>

        <div
            v-if="error || statusError"
            role="alert"
            class="flex flex-col gap-2 rounded-panel border border-border-danger bg-background-danger px-4 py-3 text-dense text-text-danger"
        >
            <span v-if="error">{{ error }}</span>
            <div v-if="statusError" class="flex items-center justify-between gap-4">
                <span>{{ t('settings.knowledge.statusFailed') }}</span>
                <Button variant="ghost" :disabled="loading || operationPending" @click="refresh">
                    {{ t('common.retry') }}
                </Button>
            </div>
        </div>

        <div v-if="loading && !loaded" class="text-dense text-text-secondary">
            {{ t('settings.knowledge.loading') }}
        </div>

        <template v-if="loaded">
            <div
                class="flex flex-col divide-y divide-border-subtle rounded-panel border border-border"
            >
                <article
                    v-for="model in models"
                    :key="model.id"
                    class="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between"
                >
                    <div class="flex min-w-0 flex-col gap-1">
                        <div class="flex items-center gap-2">
                            <AppIcon name="search" :size="16" class="text-text-secondary" />
                            <span class="text-dense font-medium text-text-strong">
                                {{ model.label }}
                            </span>
                            <span
                                v-if="model.active"
                                class="rounded-full bg-background-success px-2 py-0.5 text-caption text-text-success"
                            >
                                {{ t('settings.knowledge.active') }}
                            </span>
                            <span
                                v-else-if="model.installed"
                                class="rounded-full bg-surface-hover px-2 py-0.5 text-caption text-text-secondary"
                            >
                                {{ t('settings.knowledge.installed') }}
                            </span>
                        </div>
                        <span class="text-caption text-text-secondary">
                            {{ roleLabels[model.role] }} · {{ formatBytes(model.installedBytes) }} /
                            {{ formatBytes(model.totalBytes) }}
                        </span>
                    </div>
                    <div class="flex items-center gap-2">
                        <Button
                            v-if="!model.installed"
                            variant="outline"
                            :disabled="modelActionsDisabled"
                            @click="install(model.id)"
                        >
                            {{
                                busyId === model.id || model.busy
                                    ? t('settings.knowledge.installing')
                                    : t('settings.knowledge.install')
                            }}
                        </Button>
                        <template v-else>
                            <Button
                                v-if="!model.active"
                                variant="outline"
                                :disabled="modelActionsDisabled"
                                @click="select(model.id)"
                            >
                                {{ t('settings.knowledge.enable') }}
                            </Button>
                            <Button
                                variant="ghost"
                                :disabled="modelActionsDisabled"
                                @click="remove(model.id)"
                            >
                                {{ t('settings.knowledge.remove') }}
                            </Button>
                        </template>
                    </div>
                </article>
            </div>

            <div
                v-if="activeModel"
                class="flex flex-col divide-y divide-border-subtle rounded-panel border border-border"
            >
                <div
                    class="flex flex-col gap-2 px-4 py-4 sm:flex-row sm:items-center sm:justify-between"
                >
                    <div class="flex min-w-0 flex-col gap-1">
                        <span class="text-dense font-medium text-text-strong">
                            {{ t('settings.knowledge.indexTitle') }}
                        </span>
                        <span class="text-caption text-text-secondary">
                            {{ indexLabel }}
                        </span>
                        <span class="text-caption text-text-secondary">
                            {{ t('settings.knowledge.indexHint') }}
                        </span>
                    </div>
                    <Button variant="outline" :disabled="modelActionsDisabled" @click="rebuild">
                        {{
                            rebuilding
                                ? t('settings.knowledge.rebuilding')
                                : t('settings.knowledge.rebuild')
                        }}
                    </Button>
                </div>
            </div>

            <p v-else-if="installed > 0" class="text-caption text-text-secondary">
                {{ t('settings.knowledge.noActive') }}
            </p>

            <div
                class="flex flex-col gap-3 rounded-panel border border-border px-4 py-4 sm:flex-row sm:items-center sm:justify-between"
            >
                <div class="flex min-w-0 flex-col gap-1">
                    <span class="text-dense font-medium text-text-strong">
                        {{ t('settings.knowledge.extensionTitle') }}
                    </span>
                    <span class="text-caption text-text-secondary">
                        {{ t('settings.knowledge.extensionDescription') }}
                    </span>
                    <span v-if="extension" class="text-caption text-text-secondary">
                        <template v-if="!extension.supported">
                            {{ t('settings.knowledge.extensionUnsupported') }}
                        </template>
                        <template v-else-if="extension.registeredBrowsers.length">
                            {{
                                t('settings.knowledge.extensionRegistered', {
                                    browsers: extension.registeredBrowsers.join('、'),
                                })
                            }}
                        </template>
                        <template v-else>
                            {{ t('settings.knowledge.extensionMissing') }}
                        </template>
                        · {{ t('settings.knowledge.extensionId') }}:
                        {{ extension.extensionId }}
                    </span>
                    <span
                        v-if="extension?.supported && !extension.hostPath"
                        class="text-caption text-text-danger"
                    >
                        {{ t('settings.knowledge.extensionHostMissing') }}
                    </span>
                </div>
                <div v-if="extension?.supported" class="flex items-center gap-2">
                    <Button
                        variant="outline"
                        :disabled="
                            loading || operationPending || statusError || !extension.hostPath
                        "
                        @click="registerExtension"
                    >
                        {{
                            extensionBusy
                                ? t('settings.knowledge.extensionBusy')
                                : t('settings.knowledge.extensionRegister')
                        }}
                    </Button>
                    <Button
                        v-if="extension.registeredBrowsers.length"
                        variant="ghost"
                        :disabled="loading || operationPending || statusError"
                        @click="unregisterExtension"
                    >
                        {{ t('settings.knowledge.extensionUnregister') }}
                    </Button>
                </div>
            </div>

            <div class="flex items-center justify-between gap-4">
                <span class="text-caption text-text-secondary">
                    {{ t('settings.knowledge.installedCount', { count: installed }) }}
                </span>
                <Button
                    v-if="hostBusy"
                    variant="ghost"
                    :disabled="loading || operationPending"
                    @click="refresh"
                >
                    {{ t('settings.knowledge.refresh') }}
                </Button>
                <Button
                    variant="ghost"
                    :disabled="modelActionsDisabled || !cleanupBytes"
                    @click="cleanup"
                >
                    {{
                        cleaning
                            ? t('settings.knowledge.cleaning')
                            : cleanupBytes !== null && cleanupBytes > 0
                              ? t('settings.knowledge.cleanupWithSize', {
                                    size: formatBytes(cleanupBytes),
                                })
                              : t('settings.knowledge.cleanup')
                    }}
                </Button>
            </div>
        </template>
    </section>
</template>
