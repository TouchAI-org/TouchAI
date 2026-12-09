<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import { Tooltip, TooltipContent, TooltipTrigger } from '@components/ui/tooltip';
    /**
     * Activity calendar heatmap.
     *
     * - weeks as columns, weekdays as rows, starting Monday; missing days count as 0
     * - five levels split at 25/50/75% of the busiest day
     * - cells fade in column by column on mount
     * - one bubble glides between cells instead of a native title per cell
     * - the legend previews on hover, pins on click, and reports days per level
     * - arrow keys move by day and week, Home and End jump to the ends
     */
    import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

    import { useMotion } from '@/composables/useMotion';
    import { getLocale, t } from '@/i18n';

    import { type ActivityDay, buildModel, moveIndex, slotOf, toIso, toUtc } from './model';

    interface Props {
        days: ActivityDay[];
        label: string;
        /** Pin a full-year window: right edge on this week, padded back a year. */
        yearWindow?: boolean;
        /** Plot height, excluding the month row and the legend. */
        height?: number;
        weekStartsOn?: 0 | 1;
        /** Unit names used in the bubble and the legend. */
        unit?: { one: string; other: string };
        formatValue?: (value: number) => string;
        formatDate?: (date: Date) => string;
        /** Extra detail for the hovered day, such as tokens and cost. */
        detailOf?: (date: string) => string | null;
    }

    const props = withDefaults(defineProps<Props>(), {
        yearWindow: false,
        height: 150,
        weekStartsOn: 1,
        unit: () => ({ one: 'call', other: 'calls' }),
        formatValue: (value: number) => String(value),
        formatDate: undefined,
        detailOf: undefined,
    });

    defineOptions({ name: 'ActivityHeatmap' });

    const CELL = 12;
    const STEP = 15;
    const GUTTER = 26;
    const HEADER = 16;
    const WAVE = 520;
    const { reducedMotion, duration } = useMotion();

    /**
     * Pad to a fixed one-year window.
     *
     * The query returns only days with data, so building the model from it
     * would make the heatmap span first-usage to today rather than the last year.
     */
    const days = computed<ActivityDay[]>(() => {
        if (!props.yearWindow) return props.days;

        const byDate = new Map(props.days.map((day) => [day.date, day.count]));
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const end = new Date(today);
        // Align the end to the last day of this week so the final row is complete.
        const tail = (7 - ((end.getDay() - props.weekStartsOn + 7) % 7) - 1) % 7;
        end.setDate(end.getDate() + tail);

        const start = new Date(end);
        start.setDate(start.getDate() - 364);

        const filled: ActivityDay[] = [];
        for (const cursor = new Date(start); cursor <= end; cursor.setDate(cursor.getDate() + 1)) {
            const key = [
                cursor.getFullYear(),
                String(cursor.getMonth() + 1).padStart(2, '0'),
                String(cursor.getDate()).padStart(2, '0'),
            ].join('-');
            filled.push({ date: key, count: byDate.get(key) ?? 0 });
        }
        return filled;
    });

    const locale = computed(() => getLocale());
    const monthName = computed(() => {
        const formatter = new Intl.DateTimeFormat(locale.value, {
            month: 'short',
            timeZone: 'UTC',
        });
        return (date: Date) => formatter.format(date);
    });

    const model = computed(() =>
        buildModel(days.value, props.weekStartsOn, undefined, monthName.value)
    );

    // The last cell ends one STEP short of the final week's start. Ending the
    // viewBox at that edge keeps a right-aligned final month label inside it.
    const naturalWidth = computed(() => GUTTER + Math.max(0, model.value.weeks - 1) * STEP + CELL);
    const naturalHeight = computed(() => HEADER + 7 * STEP);

    /** Cells scale with the container, capped at 1.5x. */
    const containerRef = ref<HTMLElement | null>(null);
    const containerWidth = ref(0);
    const renderWidth = computed(() => {
        if (containerWidth.value <= 0) return naturalWidth.value;
        return Math.min(naturalWidth.value * 1.5, containerWidth.value - 2);
    });
    const scale = computed(() => renderWidth.value / naturalWidth.value);
    const renderHeight = computed(() => naturalHeight.value * scale.value);

    // ===== Entry: a wave across columns =====

    const revealed = ref(false);
    let timer = 0;
    let observer: ResizeObserver | null = null;

    onMounted(() => {
        const el = containerRef.value;
        if (el) {
            containerWidth.value = el.clientWidth;
            observer = new ResizeObserver((entries) => {
                const next = entries[0]?.contentRect.width ?? 0;
                if (next > 0) containerWidth.value = next;
            });
            observer.observe(el);
        }

        if (reducedMotion.value) {
            revealed.value = true;
            return;
        }
        requestAnimationFrame(() => {
            revealed.value = true;
        });
        timer = window.setTimeout(
            () => {
                revealed.value = true;
            },
            duration(WAVE + 700)
        );
    });

    onBeforeUnmount(() => {
        observer?.disconnect();
        observer = null;
        window.clearTimeout(timer);
        window.clearTimeout(hideTimer);
    });

    /** Per-cell delay grows by column, producing a left-to-right wave. */
    function delayOf(column: number): string {
        return `${duration(Math.min(column * 10, WAVE))}ms`;
    }

    // ===== Legend: preview on hover, pin on click =====

    const preview = ref<number | null>(null);
    const pinned = ref<number | null>(null);
    const highlight = computed(() => preview.value ?? pinned.value);

    let hideTimer = 0;
    function previewLevel(level: number | null): void {
        window.clearTimeout(hideTimer);
        if (level !== null) {
            preview.value = level;
        } else {
            hideTimer = window.setTimeout(() => {
                preview.value = null;
            }, 90);
        }
    }

    function pinLevel(level: number): void {
        pinned.value = pinned.value === level ? null : level;
    }

    /** Days per level, reported by the legend. */
    const levelDays = computed(() => model.value.perLevel);

    // ===== Bubble =====

    const focusIndex = ref<number | null>(null);

    const activeIndex = computed(() => focusIndex.value);

    const activeCell = computed(() => {
        const index = activeIndex.value;
        if (index === null) return null;
        const date = toIso(model.value.start + index * 86_400_000);
        return {
            index,
            date,
            count: model.value.counts[index] ?? 0,
            level: model.value.levels[index] ?? 0,
            ...slotOf(model.value, index),
        };
    });

    const tooltipAnchor = computed(() => {
        const cell = activeCell.value;
        return {
            contextElement: containerRef.value ?? undefined,
            getBoundingClientRect: () => {
                const rect = containerRef.value?.getBoundingClientRect();
                const x = cell ? (GUTTER + cell.column * STEP + CELL / 2) * scale.value : 0;
                const y = cell ? (HEADER + cell.row * STEP) * scale.value : 0;
                return new DOMRect(
                    (rect?.left ?? 0) + x,
                    (rect?.top ?? 0) + y,
                    0,
                    CELL * scale.value
                );
            },
        };
    });

    /** Date label, preferring the caller-supplied formatter. */
    function dateText(iso: string): string {
        const date = new Date(toUtc(iso));
        if (props.formatDate) return props.formatDate(date);
        return new Intl.DateTimeFormat(locale.value, {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            timeZone: 'UTC',
        }).format(date);
    }

    const unitText = computed(() =>
        (activeCell.value?.count ?? 0) === 1 ? props.unit.one : props.unit.other
    );

    /** Legend prefix and the day unit. */
    const unitLabel = computed(() => t('settings.usage.heatmap.legendUnit'));
    const dayLabel = computed(() => t('settings.usage.heatmap.legendDay'));

    // ===== Keyboard =====

    function onKeydown(event: KeyboardEvent): void {
        const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
        if (event.key === 'Escape') {
            focusIndex.value = null;
            return;
        }
        if (!keys.includes(event.key)) return;
        event.preventDefault();
        const current = focusIndex.value ?? model.value.length - 1;
        focusIndex.value = moveIndex(model.value, current, event.key);
    }

    // ===== Render helpers =====

    const LEVEL_FILL = [
        'fill-chart-heat-empty',
        'fill-chart-heat-low',
        'fill-chart-heat-medium',
        'fill-chart-heat-high',
        'fill-chart-heat-peak',
    ];
    const LEVEL_BG = [
        'bg-chart-heat-empty',
        'bg-chart-heat-low',
        'bg-chart-heat-medium',
        'bg-chart-heat-high',
        'bg-chart-heat-peak',
    ];

    const WEEKDAY_LABELS = computed(() => {
        const formatter = new Intl.DateTimeFormat(locale.value, {
            weekday: 'narrow',
            timeZone: 'UTC',
        });
        // Label rows 1, 3, and 5 only; labelling every row covers the cells.
        return [1, 3, 5].map((row) => ({
            row,
            text: formatter.format(new Date(Date.UTC(2026, 0, 4 + row))),
        }));
    });

    function opacityOf(index: number): number {
        if (highlight.value === null) return 1;
        return model.value.levels[index] === highlight.value ? 1 : 0.22;
    }
</script>

<template>
    <figure class="m-0 min-w-0">
        <div ref="containerRef" class="relative">
            <svg
                :viewBox="`0 0 ${naturalWidth} ${naturalHeight}`"
                :width="renderWidth"
                :height="renderHeight"
                class="block max-w-full outline-none"
                role="img"
                :aria-label="label"
                tabindex="0"
                @keydown="onKeydown"
                @blur="focusIndex = null"
            >
                <!-- 月份 -->
                <text
                    v-for="month in model.months"
                    :key="`m-${month.column}`"
                    :x="
                        month.align === 'end'
                            ? GUTTER + month.column * STEP + CELL
                            : GUTTER + month.column * STEP
                    "
                    y="11"
                    :text-anchor="month.align"
                    class="fill-text-tertiary"
                    font-size="10"
                >
                    {{ month.label }}
                </text>

                <!-- 星期 -->
                <text
                    v-for="day in WEEKDAY_LABELS"
                    :key="`w-${day.row}`"
                    :x="GUTTER - 5"
                    :y="HEADER + day.row * STEP + CELL * 0.82"
                    text-anchor="end"
                    class="fill-text-tertiary"
                    font-size="9"
                >
                    {{ day.text }}
                </text>

                <g :transform="`translate(${GUTTER}, ${HEADER})`">
                    <rect
                        v-for="(level, index) in model.levels"
                        :key="index"
                        :data-day="toIso(model.start + index * 86400000)"
                        :data-level="level"
                        :x="slotOf(model, index).column * STEP"
                        :y="slotOf(model, index).row * STEP"
                        :width="CELL"
                        :height="CELL"
                        rx="2.5"
                        :class="LEVEL_FILL[level]"
                        :style="{
                            opacity: revealed || reducedMotion ? opacityOf(index) : 0,
                            transition: `opacity ${duration(280)}ms ease-out ${delayOf(slotOf(model, index).column)}`,
                            cursor: 'pointer',
                        }"
                        @pointerenter="focusIndex = index"
                        @pointerleave="focusIndex = null"
                    />
                </g>
            </svg>

            <!-- 一个气泡跟住当前格子 -->
            <Tooltip :open="Boolean(activeCell)" @update:open="!$event && (focusIndex = null)">
                <TooltipTrigger
                    as="span"
                    class="hidden"
                    aria-hidden="true"
                    :reference="tooltipAnchor"
                />
                <TooltipContent
                    v-if="activeCell"
                    side="top"
                    class="pointer-events-none"
                    data-testid="activity-heatmap-tooltip"
                >
                    <div class="text-text-heading tabular-nums">
                        {{
                            activeCell.count === 0
                                ? `0 ${unitText}`
                                : `${formatValue(activeCell.count)} ${unitText}`
                        }}
                    </div>
                    <div class="text-text-tertiary">{{ dateText(activeCell.date) }}</div>
                    <div v-if="detailOf?.(activeCell.date)" class="text-text-tertiary tabular-nums">
                        {{ detailOf(activeCell.date) }}
                    </div>
                </TooltipContent>
            </Tooltip>
        </div>

        <!-- 图例：悬停预览、点击固定，并说明这一档有多少天 -->
        <figcaption
            class="mt-2 flex flex-wrap items-center gap-1.5 text-caption text-text-tertiary"
        >
            <span class="mr-0.5">{{ unitLabel }}</span>
            <button
                v-for="(className, index) in LEVEL_BG"
                :key="index"
                type="button"
                :class="[
                    'h-2.5 w-2.5 rounded-micro transition-transform',
                    className,
                    pinned === index ? 'scale-125' : '',
                ]"
                :aria-label="`${index} ${unitText}`"
                :aria-pressed="pinned === index"
                @pointerenter="previewLevel(index)"
                @pointerleave="previewLevel(null)"
                @click="pinLevel(index)"
            />
            <span
                v-if="highlight !== null"
                class="ml-1 text-text-tertiary tabular-nums"
                data-testid="activity-heatmap-caption"
            >
                {{ levelDays[highlight] ?? 0 }} {{ dayLabel }}
            </span>
        </figcaption>
    </figure>
</template>
