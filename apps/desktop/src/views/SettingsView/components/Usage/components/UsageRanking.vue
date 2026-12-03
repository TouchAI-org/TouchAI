<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import { Tooltip } from '@components/ui/tooltip';
    import { computed } from 'vue';

    import type { UsageRankItem, UsageRankMetric } from '@/app/api/usage/queries';
    import { t } from '@/i18n';

    import { formatCost, formatDbTime, formatDuration, formatTokensCompact } from '../utils/format';

    interface Props {
        title: string;
        items: UsageRankItem[];
        metric: UsageRankMetric;
        /** Whether the "active" metric is offered; sessions only. */
        supportsDuration?: boolean;
        /** Whether to show an icon; unused by the model ranking. */
        /** Whether to show an icon. Kept for older call sites. */
        showIcon?: boolean;
        loading?: boolean;
        /** Currently selected item id, used to highlight the active filter. */
        selectedId?: number | null;
    }

    const props = withDefaults(defineProps<Props>(), {
        supportsDuration: false,
        showIcon: false,
        loading: false,
        selectedId: null,
    });

    const emit = defineEmits<{
        (event: 'update:metric', value: UsageRankMetric): void;
        /** Clicking a row asks the parent to filter by it. */
        (event: 'select', id: number | null): void;
    }>();

    /**
     * Clicking the selected row again clears the filter, so returning to the
     * unfiltered view does not require hunting for a reset control.
     */
    function pick(id: number | null): void {
        if (id === null) return;
        emit('select', props.selectedId === id ? null : id);
    }

    defineOptions({ name: 'UsageRanking' });

    /** Height of one row. */
    const ROW_HEIGHT = 44;

    /** Each ranking fits its entries; additional rows scroll after the fourth. */
    const boxHeight = computed(() => `${Math.min(props.items.length, 4) * ROW_HEIGHT}px`);

    /** Bars are relative to the leader, not to the total; the latter hides rank 5. */
    const peak = computed(() => Math.max(1, ...props.items.map((item) => valueOf(item))));

    function valueOf(item: UsageRankItem): number {
        if (props.metric === 'cost') return item.costMicros;
        if (props.metric === 'duration') return item.durationMs ?? 0;
        return item.tokens;
    }

    function barWidth(item: UsageRankItem): string {
        return `${Math.max(2, (valueOf(item) / peak.value) * 100)}%`;
    }

    function valueText(item: UsageRankItem): string {
        if (props.metric === 'cost') {
            return item.unpricedCount > 0
                ? `≥ ${formatCost(item.costMicros)}`
                : formatCost(item.costMicros);
        }
        if (props.metric === 'duration') return formatDuration(item.durationMs);
        return formatTokensCompact(item.tokens);
    }

    /** Session subtitle: model and last active time. */
    function subtitleOf(item: UsageRankItem): string {
        const parts = [item.subtitle, item.lastAt ? formatDbTime(item.lastAt) : null].filter(
            Boolean
        );
        return parts.join(' ');
    }

    const metricOptions = computed<Array<{ value: UsageRankMetric; label: string }>>(() => {
        const base: Array<{ value: UsageRankMetric; label: string }> = [
            { value: 'tokens', label: t('settings.usage.ranking.metric.tokens') },
            { value: 'cost', label: t('settings.usage.ranking.metric.cost') },
        ];
        if (props.supportsDuration) {
            base.push({ value: 'duration', label: t('settings.usage.ranking.metric.duration') });
        }
        return base;
    });
</script>

<template>
    <section class="flex min-h-0 flex-col gap-3" :data-testid="`settings-usage-ranking-${metric}`">
        <div class="flex items-center justify-between gap-3">
            <h2 class="settings-section-title">{{ title }}</h2>

            <div class="flex items-center gap-1">
                <button
                    v-for="option in metricOptions"
                    :key="option.value"
                    type="button"
                    :class="[
                        'rounded-control px-2.5 py-1 text-caption transition-colors',
                        metric === option.value
                            ? 'bg-surface-selected text-text-heading'
                            : 'bg-transparent text-text-secondary hover:bg-surface-hover',
                    ]"
                    :aria-pressed="metric === option.value"
                    @click="emit('update:metric', option.value)"
                >
                    {{ option.label }}
                </button>
            </div>
        </div>

        <div class="flex min-h-0 flex-1 flex-col rounded-card bg-metric-surface/80 p-4">
            <!-- 骨架写在组件内部：和真实内容同一份布局，不会因外部改动而漂移 -->
            <div v-if="loading && items.length === 0" class="space-y-2.5">
                <div v-for="row in 5" :key="row" class="space-y-1">
                    <div class="flex items-baseline gap-2">
                        <div class="h-3 flex-1 animate-pulse rounded bg-surface-selected" />
                        <div class="h-3 w-10 animate-pulse rounded bg-surface-selected" />
                    </div>
                    <div class="h-[5px] animate-pulse rounded-full bg-surface-selected" />
                </div>
            </div>

            <div v-else-if="items.length === 0" class="py-8 text-center">
                <span class="text-xs text-text-tertiary">
                    {{ t('settings.usage.group.empty') }}
                </span>
            </div>

            <div
                v-else
                :class="['settings-scrollbar overflow-y-auto', loading ? 'opacity-60' : '']"
                :style="{ height: boxHeight }"
            >
                <Tooltip
                    v-for="item in items"
                    :key="`${item.id ?? 'removed'}:${item.name}`"
                    as-child
                    :text="[item.name, subtitleOf(item)].filter(Boolean).join('\n')"
                    :when-truncated="subtitleOf(item) ? undefined : '[data-ranking-name]'"
                >
                    <button
                        type="button"
                        :disabled="item.id === null"
                        data-testid="settings-usage-ranking-row"
                        class="flex w-full items-center gap-2.5 rounded-action px-2 text-left transition-colors"
                        :class="
                            item.id !== null && selectedId === item.id
                                ? 'bg-surface-active'
                                : 'hover:bg-surface-active'
                        "
                        :style="{ height: `${ROW_HEIGHT}px` }"
                        :aria-pressed="item.id !== null && selectedId === item.id"
                        @click="pick(item.id)"
                    >
                        <span
                            class="w-[42%] min-w-0 shrink-0 truncate text-[12.5px] text-text-heading"
                            data-ranking-name
                        >
                            {{ item.name }}
                        </span>

                        <div
                            class="h-[5px] min-w-0 flex-1 overflow-hidden rounded-full bg-surface-selected"
                        >
                            <div
                                class="h-full rounded-full bg-control"
                                :style="{ width: barWidth(item) }"
                            />
                        </div>

                        <span
                            class="w-14 shrink-0 text-right text-[12px] text-text-secondary tabular-nums"
                        >
                            {{ valueText(item) }}
                        </span>
                    </button>
                </Tooltip>
            </div>
        </div>
    </section>
</template>
