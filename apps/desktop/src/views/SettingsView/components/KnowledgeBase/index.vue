<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { Button } from '@components/ui/button';
    import { EmptyState } from '@components/ui/empty-state';
    import { useConfirm } from '@composables/useConfirm';
    import { computed, onMounted, onUnmounted, ref, watch } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import type {
        KnowledgeExtensionHostStatus,
        KnowledgeIndexProgress,
        KnowledgeIndexStatus,
        KnowledgeModelStatus,
    } from '@/app/api/settings/knowledge';
    import {
        knowledgeExtensionSettings,
        knowledgeModelSettings,
        useKnowledgeIndexTask,
    } from '@/app/api/settings/knowledge';
    import { type MessageKey, t } from '@/i18n';

    defineOptions({ name: 'SettingsKnowledgeBaseSection' });

    const knowledgeIndexTask = useKnowledgeIndexTask();
    const models = ref<KnowledgeModelStatus[]>([]);
    const indexStatus = ref<KnowledgeIndexStatus | null>(null);
    const indexProgress = ref<KnowledgeIndexProgress>(knowledgeIndexTask.progress());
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
    const indexPending = ref(false);
    // The index keeps its own notice so a late index result cannot rewrite another error.
    const indexError = ref<string | null>(null);
    const indexFailure = ref<IndexFailure | null>(null);

    const roleLabels = {
        default: t('settings.knowledge.role.default'),
        quality: t('settings.knowledge.role.quality'),
        light: t('settings.knowledge.role.light'),
    } as const;
    const hostRecovery: Record<string, MessageKey> = {
        missing: 'settings.knowledge.extensionHostMissing',
        mismatch: 'settings.knowledge.extensionHostMismatch',
        unreadable: 'settings.knowledge.extensionHostUnreadable',
    };
    const installed = computed(() => models.value.filter((model) => model.installed).length);
    const activeModel = computed(() => models.value.find((model) => model.active) ?? null);
    const hostBusy = computed(() => models.value.some((model) => model.busy));
    const hostVerified = computed(() => {
        const current = extension.value;
        return !!current?.supported && current.integrity === 'verified';
    });
    const hostRecoveryMessage = computed<MessageKey | null>(() => {
        const current = extension.value;
        if (!current?.supported) return null;
        return hostRecovery[current.integrity] ?? null;
    });
    const hostRetry = computed(() => !!extension.value?.supported && !hostVerified.value);
    const operationPending = computed(
        () =>
            busyId.value !== null ||
            rebuilding.value ||
            cleaning.value ||
            extensionBusy.value ||
            indexPending.value
    );
    const modelActionsDisabled = computed(
        () => loading.value || statusError.value || operationPending.value || hostBusy.value
    );

    // Late results belong to this mount only; after unmount nothing may poll or restyle the row.
    let alive = true;
    // A superseded refresh may not restyle the row either, even while the component stays mounted.
    let refreshSequence = 0;
    type IndexAction = 'poll' | 'pause' | 'resume';

    interface IndexFailure {
        action: IndexAction;
        modelId: string | null;
        context: number;
    }

    // One generation per index intent, so a newer one retires an older notice.
    let indexOperation = 0;
    // A page-memory fence: what the task looks like now is not what a waiting control started on.
    let indexContext = 0;
    // Switching models retires an older control, and A to B to A must not read as no change.
    watch(
        () => activeModel.value?.id ?? null,
        () => {
            indexContext += 1;
        },
        { flush: 'sync' }
    );

    function stale(run: number): boolean {
        return !alive || run !== refreshSequence;
    }

    function staleIndex(operation: number): boolean {
        return !alive || operation !== indexOperation;
    }

    function clearIndexNotice(action?: IndexAction): void {
        // Only the operation that just settled is spent; another owed control stays shown.
        if (action && indexFailure.value && indexFailure.value.action !== action) return;
        indexError.value = null;
        indexFailure.value = null;
    }

    function noteIndexFailure(
        action: IndexAction,
        operation: number,
        context: number,
        modelId: string | null
    ): void {
        if (staleIndex(operation)) return;
        if (action === 'poll' && indexFailure.value && indexFailure.value.action !== 'poll') return;
        indexError.value = t('settings.knowledge.indexControlFailed');
        indexFailure.value = { action, modelId, context };
    }

    // A task for another model says nothing about the active one, so it never drives the row.
    const indexTask = computed(() =>
        indexProgress.value.modelId === activeModel.value?.id ? indexProgress.value : null
    );

    async function refresh() {
        if (!alive) return;
        const run = (refreshSequence += 1);
        const poll = (indexOperation += 1);
        const context = indexContext;
        const modelId = activeModel.value?.id ?? null;
        loading.value = true;
        try {
            const [currentModels, currentExtension, currentCleanupBytes] = await Promise.all([
                knowledgeModelSettings.status(),
                knowledgeExtensionSettings.status(),
                knowledgeModelSettings.cleanupPreview(),
            ]);
            if (stale(run)) return;
            const active = currentModels.find((model) => model.active);
            const currentIndex = active
                ? await knowledgeModelSettings.indexStatus(active.id)
                : null;
            if (stale(run)) return;
            models.value = currentModels;
            extension.value = currentExtension;
            cleanupBytes.value = currentCleanupBytes;
            indexStatus.value = currentIndex;
            statusError.value = false;
            loaded.value = true;
            void knowledgeIndexTask.refresh().then(
                () => {
                    if (staleIndex(poll)) return;
                    // The read settled, so only a read's own notice can go with it.
                    clearIndexNotice('poll');
                },
                (cause: unknown) => {
                    noteIndexFailure('poll', poll, context, modelId);
                    log.error('[KnowledgeSettings] Index poll failed:', cause);
                }
            );
        } catch (cause) {
            if (stale(run)) return;
            statusError.value = true;
            indexStatus.value = null;
            cleanupBytes.value = null;
            log.error('[KnowledgeSettings] Failed to read status:', cause);
        } finally {
            if (!stale(run)) loading.value = false;
        }
    }

    async function run(
        id: string,
        failure: MessageKey | ((cause: unknown) => MessageKey),
        action: () => Promise<unknown>
    ) {
        if (modelActionsDisabled.value) return;
        // This can replace the task behind an open failure, so its retry right ends here.
        indexContext += 1;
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

    // A control belongs to one phase of the active model's task, not to the row in general.
    function controlApplies(action: 'pause' | 'resume'): boolean {
        const phase = indexTask.value?.phase;
        if (!phase) return false;
        if (action === 'pause') return phase === 'building';
        return phase === 'paused' || phase === 'failed';
    }

    async function controlIndex(action: 'pause' | 'resume') {
        if (!alive || modelActionsDisabled.value || !controlApplies(action)) return;
        const operation = (indexOperation += 1);
        const context = indexContext;
        const modelId = activeModel.value?.id ?? null;
        indexPending.value = true;
        try {
            await (action === 'pause' ? knowledgeIndexTask.pause() : knowledgeIndexTask.resume());
            if (staleIndex(operation)) return;
            clearIndexNotice();
        } catch (cause) {
            noteIndexFailure(action, operation, context, modelId);
            log.error('[KnowledgeSettings] Index control failed:', cause);
        } finally {
            if (alive) indexPending.value = false;
        }
    }

    /** A still-valid failed action is worth repeating; anything else needs a fresh read. */
    function retryIndexControl() {
        if (!alive || modelActionsDisabled.value) return;
        const failure = indexFailure.value;
        if (!failure) return;
        const action = failure.action === 'poll' ? null : failure.action;
        const sameAction = Boolean(
            action &&
            failure.modelId === (activeModel.value?.id ?? null) &&
            failure.context === indexContext &&
            controlApplies(action)
        );
        clearIndexNotice();
        if (action && sameAction) return controlIndex(action);
        return refresh();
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
        // A rebuild discards the index the row showed, so an open control is no longer valid.
        indexContext += 1;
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

    function hostFailure(cause: unknown, fallback: MessageKey): MessageKey {
        const code = cause instanceof Error ? cause.message : String(cause);
        return hostRecovery[code.replace(/^knowledge_native_host_/u, '')] ?? fallback;
    }

    async function readExtensionStatus() {
        try {
            extension.value = await knowledgeExtensionSettings.status();
        } catch (cause) {
            // A failed re-read leaves the host state unknown, so the retry entry must show it.
            statusError.value = true;
            log.error('[KnowledgeSettings] Native host status unavailable:', cause);
        }
    }

    async function registerExtension() {
        if (loading.value || operationPending.value || statusError.value || !hostVerified.value) {
            return;
        }
        extensionBusy.value = true;
        try {
            extension.value = await knowledgeExtensionSettings.register();
            error.value = null;
        } catch (cause) {
            error.value = t(hostFailure(cause, 'settings.knowledge.extensionRegisterFailed'));
            log.error('[KnowledgeSettings] Native host registration failed:', cause);
            await readExtensionStatus();
        } finally {
            extensionBusy.value = false;
        }
    }

    async function unregisterExtension() {
        if (loading.value || operationPending.value || statusError.value) return;
        extensionBusy.value = true;
        try {
            extension.value = await knowledgeExtensionSettings.unregister();
            error.value = null;
        } catch (cause) {
            error.value = t(hostFailure(cause, 'settings.knowledge.extensionUnregisterFailed'));
            log.error('[KnowledgeSettings] Native host unregistration failed:', cause);
            await readExtensionStatus();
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
        const task = indexTask.value;
        if (task?.phase === 'building') {
            return t('settings.knowledge.indexBuilding', { done: task.done, total: task.total });
        }
        if (task?.phase === 'paused') {
            return t('settings.knowledge.indexPaused', { done: task.done, total: task.total });
        }
        if (task?.phase === 'failed') return t('settings.knowledge.indexFailed');
        // Only the task the owner finished for this model may report a finished index.
        if (task?.phase === 'ready') {
            return t('settings.knowledge.indexReady', { chunks: task.done });
        }
        // A file on disk without a finished task is a cache, not a verified index.
        const status = indexStatus.value;
        if (!status) return t('settings.knowledge.statusFailed');
        if (!status.present) return t('settings.knowledge.indexMissing');
        return status.chunks === null
            ? t('settings.knowledge.indexPresent')
            : t('settings.knowledge.indexUnverified', { chunks: status.chunks });
    });

    const indexBuilding = computed(() => indexTask.value?.phase === 'building');
    const indexNeedsContinue = computed(
        () => indexTask.value?.phase === 'paused' || indexTask.value?.phase === 'failed'
    );
    const indexResumeLabel = computed<MessageKey>(() =>
        indexTask.value?.phase === 'paused' ? 'settings.knowledge.resume' : 'common.retry'
    );

    let watchIndex: (() => void) | null = null;

    onMounted(() => {
        indexProgress.value = knowledgeIndexTask.progress();
        watchIndex = knowledgeIndexTask.subscribe((progress) => {
            if (!alive) return;
            // An accepted notification can hide a new owner or version behind the same counts.
            indexContext += 1;
            indexProgress.value = progress;
        });
        void refresh();
    });

    onUnmounted(() => {
        alive = false;
        watchIndex?.();
        watchIndex = null;
    });
</script>

<template>
    <section class="flex flex-col gap-6">
        <header class="flex flex-col gap-1">
            <h2 class="text-title font-semibold text-text-heading">
                {{ t('settings.knowledge.title') }}
            </h2>
            <p class="text-dense text-text-secondary">
                {{ t('settings.knowledge.description') }}
            </p>
        </header>

        <EmptyState
            v-if="error || statusError || indexError"
            data-testid="knowledge-errors"
            type="error"
            size="inline"
            :title="error || indexError || t('settings.knowledge.statusFailed')"
            class="justify-start rounded-panel border border-border-danger bg-background-danger px-4 py-3 text-left"
        >
            <template
                v-if="(error && indexError) || (statusError && (error || indexError))"
                #description
            >
                <span v-if="error && indexError" class="block">{{ indexError }}</span>
                <span v-if="statusError && (error || indexError)" class="block">
                    {{ t('settings.knowledge.statusFailed') }}
                </span>
            </template>
            <template #actions>
                <Button
                    v-if="indexFailure"
                    variant="ghost"
                    size="xs"
                    :disabled="modelActionsDisabled"
                    @click="retryIndexControl"
                >
                    {{ t('common.retry') }}
                </Button>
                <Button
                    v-if="statusError"
                    variant="ghost"
                    size="xs"
                    :disabled="loading || operationPending"
                    @click="refresh"
                >
                    {{ t('common.retry') }}
                </Button>
            </template>
        </EmptyState>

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
                            <span class="text-dense font-medium text-text-heading">
                                {{ model.label }}
                            </span>
                            <span
                                v-if="model.active"
                                class="rounded-badge bg-background-success px-2 py-0.5 text-caption text-text-success"
                            >
                                {{ t('settings.knowledge.active') }}
                            </span>
                            <span
                                v-else-if="model.installed"
                                class="rounded-badge bg-surface-hover px-2 py-0.5 text-caption text-text-secondary"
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
                        <span class="text-dense font-medium text-text-heading">
                            {{ t('settings.knowledge.indexTitle') }}
                        </span>
                        <span class="text-caption text-text-secondary">
                            {{ indexLabel }}
                        </span>
                        <span class="text-caption text-text-secondary">
                            {{ t('settings.knowledge.indexHint') }}
                        </span>
                    </div>
                    <div class="flex items-center gap-2">
                        <Button
                            v-if="indexBuilding"
                            variant="ghost"
                            :disabled="modelActionsDisabled"
                            @click="controlIndex('pause')"
                        >
                            {{ t('settings.knowledge.pause') }}
                        </Button>
                        <Button
                            v-else-if="indexNeedsContinue"
                            variant="outline"
                            :disabled="modelActionsDisabled"
                            @click="controlIndex('resume')"
                        >
                            {{ t(indexResumeLabel) }}
                        </Button>
                        <Button variant="outline" :disabled="modelActionsDisabled" @click="rebuild">
                            {{
                                rebuilding
                                    ? t('settings.knowledge.rebuilding')
                                    : t('settings.knowledge.rebuild')
                            }}
                        </Button>
                    </div>
                </div>
            </div>

            <p v-else-if="installed > 0" class="text-caption text-text-secondary">
                {{ t('settings.knowledge.noActive') }}
            </p>

            <div
                class="flex flex-col gap-3 rounded-panel border border-border px-4 py-4 sm:flex-row sm:items-center sm:justify-between"
            >
                <div class="flex min-w-0 flex-col gap-1">
                    <span class="text-dense font-medium text-text-heading">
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
                    <EmptyState
                        v-if="hostRecoveryMessage"
                        type="error"
                        size="inline"
                        :title="t(hostRecoveryMessage)"
                        class="justify-start px-0 py-0"
                    />
                </div>
                <div v-if="extension?.supported" class="flex items-center gap-2">
                    <Button
                        variant="outline"
                        :disabled="loading || operationPending || statusError || !hostVerified"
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
                    v-if="hostBusy || hostRetry"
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
