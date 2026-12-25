<script setup lang="ts">
    import StatusDialog from '@components/StatusDialog.vue';
    import { Button } from '@components/ui/button';
    import RefreshButton from '@components/ui/button/RefreshButton.vue';
    import DonutChart from '@components/ui/donut-chart/DonutChart.vue';
    import { computed, onMounted, onUnmounted, ref, watch } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import {
        type StorageCategory,
        type StorageCleanupResult,
        type StorageCleanupSelection,
        type StorageScanProgress,
        type StorageSummary,
        useStorageApi,
    } from '@/app/api/settings/storage';
    import { getLocale, type MessageKey, t, tp } from '@/i18n';

    import CleanupResultDetails from './CleanupResultDetails.vue';
    import StorageCleanupDialog from './StorageCleanupDialog.vue';
    import { storageErrorKey } from './storageFeedback';
    import { storageSummaryForUi } from './storageVisibility';

    defineOptions({
        name: 'SettingsStorageSection',
    });

    const props = withDefaults(defineProps<{ disabled?: boolean; operationActive?: boolean }>(), {
        disabled: false,
        operationActive: false,
    });
    const emit = defineEmits<{ busyChange: [busy: boolean]; cleaned: [] }>();

    type Operation = 'cleanup' | 'scan' | 'restart';

    const CATEGORY_LABELS: Record<StorageCategory, MessageKey> = {
        attachments: 'settings.storage.category.attachments',
        clipboard: 'settings.storage.category.clipboard',
        thumbnails: 'settings.storage.category.thumbnails',
        temporary: 'settings.storage.category.temporary',
        recordings: 'settings.storage.category.recordings',
        logs: 'settings.storage.category.logs',
        database: 'settings.storage.category.database',
        assets: 'settings.storage.category.assets',
        browser: 'settings.storage.category.browser',
    };
    const SIZE_UNITS: MessageKey[] = [
        'settings.storage.units.bytes',
        'settings.storage.units.kibibytes',
        'settings.storage.units.mebibytes',
        'settings.storage.units.gibibytes',
        'settings.storage.units.tebibytes',
    ];
    const storageService = useStorageApi();
    const summary = ref<StorageSummary | null>(null);
    const scanProgress = ref<StorageScanProgress | null>(null);
    const operation = ref<Operation | null>(null);
    const selectionOpen = ref(false);
    const readingItems = ref(false);
    const restartRequired = ref(false);
    const errorKey = ref<MessageKey | null>(null);
    const cleanupResult = ref<StorageCleanupResult | null>(null);
    const feedbackOpen = ref(false);
    let disposed = false;

    const numberFormatter = computed(
        () => new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 1 })
    );
    const visibleSummary = computed(() =>
        summary.value ? storageSummaryForUi(summary.value) : null
    );
    const categories = computed(() => {
        const measured = scanProgress.value?.categories ?? visibleSummary.value?.categories ?? [];
        return (Object.keys(CATEGORY_LABELS) as StorageCategory[])
            .map((key) => {
                const category = measured.find((category) => category.id === key);
                const value = category?.bytes ?? 0;
                const logicalValue = category?.logicalBytes ?? value;
                return {
                    key,
                    label: t(CATEGORY_LABELS[key]),
                    value,
                    logicalValue,
                    countedElsewhere: value === 0 && logicalValue > 0,
                    fileCount: category?.fileCount ?? 0,
                };
            })
            .sort((first, second) => second.value - first.value);
    });
    const totalBytes = computed(
        () => scanProgress.value?.totalBytes ?? visibleSummary.value?.totalBytes ?? 0
    );
    const occupiedSlices = computed(() =>
        categories.value
            .filter((category) => category.value > 0)
            .map(({ key, label, value }) => ({ key, label, value }))
    );
    const unavailable = computed(
        () => props.disabled || restartRequired.value || !summary.value || errorKey.value !== null
    );
    const actionsDisabled = computed(() => operation.value !== null || unavailable.value);
    const refreshLabel = computed(() =>
        t(operation.value === 'scan' ? 'settings.storage.scanning' : 'settings.storage.refresh')
    );
    const feedbackMessage = computed(() => {
        if (errorKey.value) return t(errorKey.value);
        if (cleanupResult.value) {
            return t('settings.dataOperation.cleanupResult', {
                count: cleanupResult.value.removedFiles,
                bytes: formatBytes(cleanupResult.value.releasedBytes),
            });
        }
        const warning = summary.value?.warnings[0];
        return warning ? t(storageErrorKey(warning, 'settings.storage.errors.scanIncomplete')) : '';
    });

    function formatBytes(bytes: number): string {
        const value = Number.isFinite(bytes) ? Math.max(0, bytes) : 0;
        const unitIndex = Math.min(
            Math.max(0, Math.floor(Math.log2(value || 1) / 10)),
            SIZE_UNITS.length - 1
        );
        return t('settings.storage.size', {
            value: numberFormatter.value.format(value / 1024 ** unitIndex),
            unit: t(SIZE_UNITS[unitIndex] ?? 'settings.storage.units.bytes'),
        });
    }

    function reportError(error: unknown, fallback: MessageKey, action: Operation) {
        const key = storageErrorKey(error, fallback);
        log.error('[Storage] Maintenance action failed', {
            action,
            code: key,
        });
        if (disposed) return;
        errorKey.value = key;
        feedbackOpen.value = !props.operationActive;
    }

    async function readSummary() {
        scanProgress.value = { categories: [], totalBytes: 0 };
        try {
            const nextSummary = await storageService.scan((progress) => {
                if (!disposed) scanProgress.value = progress;
            });
            if (disposed) return;
            summary.value = nextSummary;
            errorKey.value = null;
            feedbackOpen.value = nextSummary.warnings.length > 0 && !props.operationActive;
        } catch (error) {
            reportError(error, 'settings.storage.scanFailed', 'scan');
        } finally {
            if (!disposed) scanProgress.value = null;
        }
    }

    async function refresh() {
        if (disposed || operation.value !== null || readingItems.value) return;
        operation.value = 'scan';
        errorKey.value = null;
        cleanupResult.value = null;
        feedbackOpen.value = false;
        try {
            await readSummary();
        } finally {
            if (!disposed) operation.value = null;
        }
    }

    async function restart() {
        operation.value = 'restart';
        try {
            await storageService.relaunch();
        } catch (error) {
            log.error('[Storage] Cleanup requires a manual restart', error);
            if (!disposed) {
                errorKey.value = 'settings.dataOperation.restartFailed';
                feedbackOpen.value = !props.operationActive;
            }
        } finally {
            if (!disposed) operation.value = null;
        }
    }

    async function cleanup(selection: StorageCleanupSelection) {
        if (disposed || actionsDisabled.value || readingItems.value || !selectionOpen.value) return;
        operation.value = 'cleanup';
        try {
            cleanupResult.value = null;
            const result = await storageService.cleanupSelected(selection);
            const incomplete =
                result.failedFiles > 0 ||
                result.pendingBytes > 0 ||
                result.summary.warnings.length > 0;
            if (!disposed) {
                selectionOpen.value = false;
                summary.value = result.summary;
                cleanupResult.value = result;
                restartRequired.value = result.restartRequired === true;
                if (!result.restartRequired) emit('cleaned');
                feedbackOpen.value = !props.operationActive;
            }
            if (result.restartRequired && (!incomplete || disposed)) await restart();
        } catch (error) {
            if (!disposed) selectionOpen.value = false;
            reportError(error, 'settings.storage.cleanupFailed', 'cleanup');
        } finally {
            if (!disposed) operation.value = null;
        }
    }

    watch(
        () => props.operationActive,
        (active) => {
            if (active) feedbackOpen.value = false;
        }
    );

    watch(
        () =>
            operation.value !== null ||
            selectionOpen.value ||
            readingItems.value ||
            restartRequired.value ||
            summary.value?.busy === true ||
            errorKey.value === 'settings.storage.errors.busy',
        (busy) => emit('busyChange', busy),
        { immediate: true }
    );
    onMounted(refresh);
    onUnmounted(() => {
        disposed = true;
        emit('busyChange', false);
    });
    defineExpose({ refresh });
</script>

<template>
    <section
        class="@container space-y-4"
        data-testid="settings-storage-section"
        data-settings-search-target="storage"
        :aria-busy="operation !== null || readingItems"
    >
        <div class="flex items-center justify-between gap-4">
            <h2 class="settings-section-title">{{ t('settings.storage.title') }}</h2>
            <RefreshButton
                data-testid="settings-storage-refresh"
                :label="refreshLabel"
                :loading="operation === 'scan'"
                :disabled="
                    props.disabled ||
                    operation !== null ||
                    selectionOpen ||
                    readingItems ||
                    restartRequired
                "
                @click="refresh"
            />
        </div>

        <DonutChart
            data-testid="settings-storage-total"
            :data="occupiedSlices"
            :group-below="0"
            :max-segments="categories.length"
            :total-value="totalBytes"
            :total-label="
                t(operation === 'scan' ? 'settings.storage.scanned' : 'settings.storage.total')
            "
            :format-value="formatBytes"
            :size="176"
            :thickness="22"
        >
            <template #center-detail="{ activeKey }">
                <span v-if="activeKey" class="text-2xs text-text-secondary">
                    {{
                        tp(
                            'settings.storage.files',
                            categories.find((category) => category.key === activeKey)?.fileCount ??
                                0
                        )
                    }}
                </span>
            </template>
            <template #caption>
                <div data-settings-search-target="storage-cleanup">
                    <Button
                        variant="strong"
                        data-testid="settings-storage-cleanup"
                        :disabled="actionsDisabled || readingItems"
                        @click="selectionOpen = true"
                    >
                        {{ t('settings.storage.selection.title') }}
                    </Button>
                </div>
            </template>
            <template #legend="{ colorOf, shareOf, bindItem, activeKey }">
                <ul
                    class="settings-storage-legend m-0 min-w-0 flex-1 list-none p-0 @xl:columns-2 @xl:gap-x-4"
                >
                    <li
                        v-for="category in categories"
                        :key="category.key"
                        :data-testid="`settings-storage-category-${category.key}`"
                        :data-settings-search-target="`storage-category-${category.key}`"
                        class="break-inside-avoid"
                    >
                        <component
                            :is="category.countedElsewhere ? 'div' : Button"
                            :variant="category.countedElsewhere ? undefined : 'ghost'"
                            class="flex w-full min-w-0 items-center justify-between gap-2 rounded-control px-2 py-1.5 text-left"
                            :class="{
                                'enabled:hover:bg-surface-hover': category.value > 0,
                                'bg-surface-hover':
                                    category.value > 0 && activeKey === category.key,
                            }"
                            :aria-description="
                                category.countedElsewhere
                                    ? undefined
                                    : `${tp('settings.storage.files', category.fileCount)} · ${shareOf(category.value)}`
                            "
                            :disabled="
                                !category.countedElsewhere && category.value === 0
                                    ? true
                                    : undefined
                            "
                            :data-settings-search-target="
                                category.key === 'database'
                                    ? 'storage-compaction'
                                    : category.key === 'recordings' || category.key === 'logs'
                                      ? `storage-${category.key}`
                                      : undefined
                            "
                            v-bind="category.value > 0 ? bindItem(category.key) : {}"
                        >
                            <span class="flex min-w-0 items-center gap-2.5">
                                <span
                                    class="size-2 shrink-0 rounded-full bg-border"
                                    :style="
                                        category.value > 0
                                            ? { backgroundColor: colorOf(category) }
                                            : undefined
                                    "
                                    aria-hidden="true"
                                />
                                <span
                                    class="min-w-0 truncate text-compact leading-5 font-medium text-settings-text"
                                >
                                    {{ category.label }}
                                </span>
                            </span>
                            <span
                                class="flex shrink-0 items-center gap-1.5 text-right text-compact whitespace-nowrap tabular-nums"
                                :class="
                                    category.countedElsewhere
                                        ? 'text-muted-foreground'
                                        : 'text-settings-text'
                                "
                            >
                                <span v-if="category.countedElsewhere" class="text-2xs">
                                    {{ t('settings.storage.countedElsewhere') }}
                                </span>
                                <template v-else>{{ formatBytes(category.value) }}</template>
                            </span>
                        </component>
                    </li>
                </ul>
            </template>
        </DonutChart>

        <StorageCleanupDialog
            v-if="summary"
            :open="selectionOpen && !operationActive"
            :disabled="actionsDisabled"
            :busy="operation === 'cleanup'"
            :storage-busy="summary?.busy === true"
            :summary="summary"
            :categories="categories"
            :format-bytes="formatBytes"
            @close="selectionOpen = false"
            @confirm="cleanup"
            @reading-change="readingItems = $event"
        />

        <StatusDialog
            v-if="feedbackOpen && !operationActive"
            :title="
                t(cleanupResult ? 'settings.storage.selection.title' : 'settings.storage.title')
            "
            :message="feedbackMessage"
            :status="
                errorKey
                    ? 'error'
                    : cleanupResult?.failedFiles ||
                        cleanupResult?.pendingBytes ||
                        summary?.warnings.length
                      ? 'warning'
                      : 'success'
            "
            :dismissible="!restartRequired"
            :action-label="
                t(
                    restartRequired
                        ? 'settings.storage.selection.restart'
                        : errorKey
                          ? 'settings.storage.refresh'
                          : 'window.close'
                )
            "
            :cancel-label="errorKey && !restartRequired ? t('window.close') : undefined"
            :action-disabled="operation !== null"
            @action="restartRequired ? restart() : errorKey ? refresh() : (feedbackOpen = false)"
            @cancel="feedbackOpen = false"
            @dismiss="feedbackOpen = false"
        >
            <CleanupResultDetails
                v-if="cleanupResult"
                :result="cleanupResult"
                :format-bytes="formatBytes"
            />
        </StatusDialog>
        <div class="pt-8">
            <slot />
        </div>
    </section>
</template>
