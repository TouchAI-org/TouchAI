<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import BarChart from '@components/ui/bar-chart/BarChart.vue';
    import { Button } from '@components/ui/button';
    import { computed, ref } from 'vue';

    import type { UsageTrendPoint } from '@/app/api/usage/queries';
    import { t } from '@/i18n';

    import {
        formatCostCompact,
        formatDayLabel,
        formatInt,
        formatTokensCompact,
    } from '../utils/format';

    type Metric = 'tokens' | 'requests' | 'cost';
    type Dimension = 'model' | 'provider';

    interface Props {
        points: UsageTrendPoint[];
        bucket: 'minute' | 'hour' | 'day';
        /** Real bucket width in ms, used for label granularity and rate conversion. */
        bucketMs?: number;
        dimension: Dimension;
        /** Show only the top N groups; the rest fold into "other". */
        maxSeries?: number;
    }

    const props = withDefaults(defineProps<Props>(), { maxSeries: 5 });

    const emit = defineEmits<{ (event: 'update:dimension', value: Dimension): void }>();

    defineOptions({ name: 'UsageChart' });

    const metric = ref<Metric>('tokens');
    const hasData = computed(() =>
        props.points.some((point) => point.requests > 0 || point.tokens > 0 || point.costMicros > 0)
    );

    const METRIC_OPTIONS: Metric[] = ['tokens', 'requests', 'cost'];

    /** Shared palette with the donut and the live curve. */
    const PALETTE = [
        'var(--color-chart-1)',
        'var(--color-chart-2)',
        'var(--color-chart-3)',
        'var(--color-chart-4)',
        'var(--color-chart-5)',
        'var(--color-chart-6)',
    ];
    const OTHER_COLOR = 'var(--color-chart-other)';

    function valueOf(input: { tokens: number; requests: number; costMicros: number }): number {
        if (metric.value === 'requests') return input.requests;
        if (metric.value === 'cost') return input.costMicros / 1_000_000;
        return input.tokens;
    }

    /** Top N groups across the whole range; the rest merge into "other". */
    const series = computed(() => {
        const totals = new Map<string, number>();
        for (const point of props.points) {
            for (const segment of point.segments) {
                totals.set(segment.name, (totals.get(segment.name) ?? 0) + valueOf(segment));
            }
        }

        const ranked = [...totals.entries()].sort((left, right) => right[1] - left[1]);
        const top = ranked.slice(0, props.maxSeries).map(([name]) => name);
        const hasOther = ranked.length > top.length;

        return [
            ...top.map((name, index) => ({
                key: name,
                label: name,
                color: PALETTE[index % PALETTE.length]!,
            })),
            ...(hasOther
                ? [{ key: '__other', label: t('settings.usage.chart.other'), color: OTHER_COLOR }]
                : []),
        ];
    });

    /** One bar per time bucket. */
    const data = computed(() =>
        props.points.map((point) => {
            const values: Record<string, number> = Object.create(null);
            let other = 0;

            for (const segment of point.segments) {
                if (series.value.some((entry) => entry.key === segment.name)) {
                    values[segment.name] = (values[segment.name] ?? 0) + valueOf(segment);
                } else {
                    other += valueOf(segment);
                }
            }
            if (series.value.some((entry) => entry.key === '__other')) {
                values['__other'] = other;
            }

            // Labels follow the granularity: days as `9/22`, hours and minutes as clock time.
            const label =
                props.bucket === 'day' ? formatDayLabel(point.key) : point.key.slice(11, 16);

            return { key: point.key, label, axisLabel: label, values };
        })
    );

    function formatValue(value: number): string {
        if (metric.value === 'cost') return formatCostCompact(value * 1_000_000);
        if (metric.value === 'requests') return formatInt(Math.round(value));
        return formatTokensCompact(Math.round(value));
    }

    /** Compact axis labels, so five ticks do not crowd the left edge. */
    function formatTick(value: number): string {
        if (metric.value === 'cost') return formatCostCompact(value * 1_000_000);
        if (metric.value === 'requests') return formatInt(Math.round(value));
        return formatTokensCompact(Math.round(value));
    }
</script>

<template>
    <section v-if="hasData" class="space-y-3" data-testid="settings-usage-chart">
        <!-- 小标题与切换留在卡外，与首屏卡片保持同一套节奏 -->
        <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="settings-section-title">
                {{ t('settings.usage.chart.title') }}
            </h2>

            <div class="flex items-center gap-1">
                <Button
                    v-for="option in ['model', 'provider'] as Dimension[]"
                    :key="option"
                    variant="ghost"
                    size="sm"
                    class="px-2.5 py-1 text-caption"
                    :class="[
                        'rounded-control-sm px-2.5 py-1 text-caption transition-colors',
                        dimension === option
                            ? 'bg-surface-selected text-text-heading'
                            : 'bg-transparent text-text-secondary hover:bg-surface-hover',
                    ]"
                    :aria-pressed="dimension === option"
                    @click="emit('update:dimension', option)"
                >
                    {{ t(`settings.usage.breakdown.by.${option}`) }}
                </Button>

                <span class="mx-1 h-4 w-px bg-border" aria-hidden="true" />

                <Button
                    v-for="option in METRIC_OPTIONS"
                    :key="option"
                    variant="ghost"
                    size="sm"
                    class="px-2.5 py-1 text-caption"
                    :class="[
                        'rounded-control-sm px-2.5 py-1 text-caption transition-colors',
                        metric === option
                            ? 'bg-surface-selected text-text-heading'
                            : 'bg-transparent text-text-secondary hover:bg-surface-hover',
                    ]"
                    :aria-pressed="metric === option"
                    @click="metric = option"
                >
                    {{ t(`settings.usage.trend.metric.${option}`) }}
                </Button>
            </div>
        </div>

        <div class="rounded-card bg-metric-surface/80 p-4">
            <BarChart
                :data="data"
                :series="series"
                :label="t('settings.usage.chart.title')"
                :height="208"
                :format-value="formatValue"
                :format-tick="formatTick"
                :empty-label="t('settings.usage.trend.empty')"
            />
        </div>
    </section>
</template>
