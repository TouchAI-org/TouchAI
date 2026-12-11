<script setup lang="ts">
    import { computed, type CSSProperties, ref, watch } from 'vue';

    import type { ModelOption } from '@/app/api/models/selection';
    import { RadioGroup, RadioOption } from '@/components/ui/radio-group';
    import {
        ResultItem,
        ResultPanel,
        type ResultPanelShortcut,
    } from '@/components/ui/result-panel';
    import { t } from '@/i18n';

    import type { ImageDraft } from '../composables/imageComposer';

    interface Choice {
        value: string | number;
        label: string;
    }

    interface WheelRow {
        key: string;
        label: string;
        choices: readonly Choice[];
        value: string | number;
        select: (value: string | number) => void;
    }

    const props = withDefaults(
        defineProps<{
            controls: NonNullable<ModelOption['imageControls']>;
            maxHeight: number;
            compact?: boolean;
            exitDirection?: -1 | 1;
        }>(),
        { exitDirection: -1 }
    );
    const draft = defineModel<ImageDraft>({ required: true });
    const emit = defineEmits<{
        close: [];
        leave: [direction: -1 | 1];
        contentResize: [];
    }>();
    const panel = ref<InstanceType<typeof ResultPanel>>();
    const rows = ref<HTMLElement>();
    const activeRow = ref<number | null>(null);
    const qualities = ['low', 'medium', 'high'] as const;
    const sizes = [
        ['1:1', '1024x1024'],
        ['3:2', '1536x1024'],
        ['2:3', '1024x1536'],
    ] as const;
    const wheelSpacing = computed(() => (props.compact ? 32 : 36));
    const sizeChoices = computed<Choice[]>(() => [
        { value: 'auto', label: t('imageEdit.auto') },
        ...sizes.map(([label, size]) => ({ value: size, label })),
    ]);
    const qualityChoices = computed<Choice[]>(() => [
        { value: 'auto', label: t('imageEdit.auto') },
        ...qualities.map((quality) => ({
            value: quality,
            label: t(`imageEdit.${quality}`),
        })),
    ]);
    const countChoices = computed<Choice[]>(() =>
        Array.from({ length: props.controls.maxCount }, (_, index) => ({
            value: index + 1,
            label: String(index + 1),
        }))
    );
    const shortcuts = computed<ResultPanelShortcut[]>(() => [
        { keys: ['↑', '↓'], label: t('search.results.navigate') },
        { keys: ['←', '→'], label: t('imageEdit.adjust') },
        { keys: ['Esc'], label: t('search.results.close') },
    ]);
    const wheelRows = computed<WheelRow[]>(() => {
        const result: WheelRow[] = [];
        if (props.controls.size) {
            result.push({
                key: 'size',
                label: t('imageEdit.ratio'),
                choices: sizeChoices.value,
                value: draft.value.size ?? 'auto',
                select: setSize,
            });
        }
        if (props.controls.quality) {
            result.push({
                key: 'quality',
                label: t('imageEdit.quality'),
                choices: qualityChoices.value,
                value: draft.value.quality ?? 'auto',
                select: setQuality,
            });
        }
        if (props.controls.maxCount > 1) {
            result.push({
                key: 'count',
                label: t('imageEdit.count'),
                choices: countChoices.value,
                value: draft.value.count ?? 1,
                select: setCount,
            });
        }
        return result;
    });
    watch(wheelRows, (nextRows) => {
        if (!nextRows.length) {
            activeRow.value = null;
        } else if (activeRow.value !== null && activeRow.value >= nextRows.length) {
            activeRow.value = nextRows.length - 1;
        }
    });

    function setSize(value: string | number) {
        draft.value = { ...draft.value, size: sizes.find(([, size]) => size === value)?.[1] };
    }

    function setQuality(value: string | number) {
        draft.value = { ...draft.value, quality: qualities.find((quality) => quality === value) };
    }

    function setCount(value: string | number) {
        draft.value = { ...draft.value, count: Number(value) };
    }

    function groups() {
        return Array.from(rows.value?.querySelectorAll<HTMLElement>('[role="radiogroup"]') ?? []);
    }

    function groupAt(index: number) {
        return groups()[index];
    }

    function focusChoice(group: Element | null | undefined) {
        const option =
            group?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') ??
            group?.querySelector<HTMLElement>('[role="radio"]');
        option?.focus();
    }

    function setActiveRow(index: number) {
        activeRow.value = index;
    }

    function clearActiveRow(event: FocusEvent) {
        const nextTarget = event.relatedTarget;
        if (nextTarget instanceof Node && rows.value?.contains(nextTarget)) return;
        activeRow.value = null;
    }

    function focusRow(index: number) {
        const group = groupAt(index);
        if (!group) return;
        activeRow.value = index;
        focusChoice(group);
    }

    function focus() {
        focusRow(0);
    }

    function enter(direction: -1 | 1) {
        const all = groups();
        if (!all.length) return;
        focusRow(direction > 0 ? 0 : all.length - 1);
    }

    function activateRow(direction: -1 | 1, repeated = false) {
        const all = groups();
        if (!all.length) return;
        const focusedGroup =
            document.activeElement instanceof Element
                ? document.activeElement.closest('[role="radiogroup"]')
                : null;
        const focusedIndex =
            focusedGroup && rows.value?.contains(focusedGroup)
                ? all.indexOf(focusedGroup as HTMLElement)
                : -1;
        const current = focusedIndex >= 0 ? focusedIndex : activeRow.value;
        if (current === null || current < 0) {
            focusRow(direction > 0 ? 0 : all.length - 1);
            return;
        }
        const next = current + direction;
        if (next < 0) {
            if (repeated || props.exitDirection !== -1) return;
            emit('leave', direction);
            return;
        }
        if (next >= all.length) {
            if (repeated || props.exitDirection !== 1) return;
            emit('leave', direction);
            return;
        }
        focusRow(next);
    }

    function handleRowClick(index: number, event: MouseEvent) {
        activeRow.value = index;
        if (event.target instanceof Element && event.target.closest('[role="radiogroup"]')) return;
        focusChoice(groupAt(index));
    }

    function choiceIndex(choices: readonly Choice[], value: string | number) {
        return Math.max(
            0,
            choices.findIndex((choice) => String(choice.value) === String(value))
        );
    }

    function wheelDistance(index: number, selected: number, total: number) {
        let distance = index - selected;
        if (distance > total / 2) distance -= total;
        if (distance < -total / 2) distance += total;
        return distance;
    }

    function wheelItemStyle(
        index: number,
        choices: readonly Choice[],
        value: string | number
    ): CSSProperties {
        return wheelSlotStyle(wheelOffset(index, choices, value), false);
    }

    function wheelOffset(index: number, choices: readonly Choice[], value: string | number) {
        return wheelDistance(index, choiceIndex(choices, value), choices.length);
    }

    function wheelEchoes(row: WheelRow) {
        const total = row.choices.length;
        const selected = choiceIndex(row.choices, row.value);
        const realOffsets = new Set(
            row.choices.map((_, index) => wheelDistance(index, selected, total))
        );
        const echoes: { key: string; offset: number; label: string }[] = [];
        row.choices.forEach((choice, index) => {
            const primary = wheelDistance(index, selected, total);
            for (const shift of [-total, total]) {
                const offset = primary + shift;
                if (offset < -2 || offset > 2 || realOffsets.has(offset)) continue;
                echoes.push({ key: `${choice.value}:${shift}`, offset, label: choice.label });
            }
        });
        return echoes;
    }

    function wheelSlotStyle(offset: number, echo: boolean): CSSProperties {
        const magnitude = Math.abs(offset);
        const opacity = magnitude === 0 ? 1 : magnitude === 1 ? 0.62 : 0.18;
        const blur = magnitude === 0 ? 0 : magnitude === 1 ? 0.35 : 2;
        const fontSize = props.compact
            ? magnitude === 0
                ? 'var(--text-xs)'
                : 'var(--text-caption)'
            : magnitude === 0
              ? 'var(--text-sm)'
              : magnitude === 1
                ? 'var(--text-xs)'
                : 'var(--text-caption)';
        return {
            '--wheel-item-font-size': fontSize,
            transform: `translateX(${offset * wheelSpacing.value}px)`,
            filter: `blur(${blur}px)`,
            opacity,
            pointerEvents: echo ? 'none' : 'auto',
            zIndex: Math.max(1, 10 - magnitude),
        } as CSSProperties;
    }

    function handleKeydown(event: KeyboardEvent) {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            emit('close');
            return;
        }
        const movesBetweenRows = event.key === 'ArrowUp' || event.key === 'ArrowDown';
        const movesBetweenChoices = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
        if (!movesBetweenRows && !movesBetweenChoices) return;
        if (!(event.target instanceof Element)) return;
        const group = event.target.closest('[role="radiogroup"]');
        if (!group || !rows.value?.contains(group)) return;
        if (movesBetweenChoices) {
            const options = Array.from(
                group.querySelectorAll<HTMLElement>('[role="radio"]:not(:disabled)')
            );
            const index = options.findIndex(
                (option) => option.getAttribute('aria-checked') === 'true'
            );
            if (index < 0) return;
            const direction = event.key === 'ArrowRight' ? 1 : -1;
            const next = options[(index + direction + options.length) % options.length];
            event.preventDefault();
            event.stopPropagation();
            next?.focus();
            next?.click();
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        activateRow(event.key === 'ArrowDown' ? 1 : -1, event.repeat);
    }
    defineExpose({
        focus,
        enter,
        activateRow,
        getContentHeight: () => panel.value?.getContentHeight() ?? 0,
    });
</script>

<template>
    <ResultPanel
        ref="panel"
        class="t-page"
        :floating="props.compact"
        :joined="props.compact"
        :max-height="props.maxHeight"
        :shortcuts="shortcuts"
        preserve-focus
        @content-resize="emit('contentResize')"
    >
        <div
            ref="rows"
            data-local-keyboard
            @keydown.capture="handleKeydown"
            @focusout="clearActiveRow"
        >
            <ResultItem
                v-for="(row, index) in wheelRows"
                :key="row.key"
                as="div"
                :compact="props.compact"
                :show-icon="false"
                :label="row.label"
                :highlighted="activeRow === index"
                :data-image-choice-row="row.key"
                @click="handleRowClick(index, $event)"
                @focusin="setActiveRow(index)"
            >
                <template #trailing>
                    <div
                        data-image-choice-window
                        class="h-8 shrink-0 overflow-hidden"
                        :class="props.compact ? 'w-40' : 'w-44'"
                    >
                        <RadioGroup
                            variant="wheel"
                            :label="row.label"
                            :model-value="row.value"
                            @update:model-value="row.select"
                        >
                            <div
                                v-for="(choice, optionIndex) in row.choices"
                                :key="choice.value"
                                data-image-choice-item
                                :data-wheel-offset="
                                    wheelOffset(optionIndex, row.choices, row.value)
                                "
                                class="absolute top-1/2 left-1/2 -mt-4 -ml-8 h-8 w-16"
                                :style="wheelItemStyle(optionIndex, row.choices, row.value)"
                            >
                                <RadioOption
                                    variant="wheel"
                                    :compact="props.compact"
                                    :value="choice.value"
                                    :label="choice.label"
                                />
                            </div>
                            <span
                                v-for="echo in wheelEchoes(row)"
                                :key="echo.key"
                                data-image-choice-echo
                                :data-wheel-offset="echo.offset"
                                aria-hidden="true"
                                class="absolute top-1/2 left-1/2 -mt-4 -ml-8 flex h-8 w-16 items-center justify-center rounded-control font-serif leading-5 font-normal text-text-tertiary"
                                :style="wheelSlotStyle(echo.offset, true)"
                            >
                                {{ echo.label }}
                            </span>
                        </RadioGroup>
                    </div>
                </template>
            </ResultItem>
        </div>
    </ResultPanel>
</template>

<style scoped>
    [data-image-choice-window] {
        -webkit-mask-image: linear-gradient(
            to right,
            transparent 0%,
            #000 24%,
            #000 76%,
            transparent 100%
        );
        mask-image: linear-gradient(to right, transparent 0%, #000 24%, #000 76%, transparent 100%);
        -webkit-mask-repeat: no-repeat;
        mask-repeat: no-repeat;
        -webkit-mask-size: 100% 100%;
        mask-size: 100% 100%;
    }

    [data-image-choice-item] {
        transition:
            transform var(--duration-quick) var(--ease-smooth-out),
            opacity var(--duration-quick) var(--ease-smooth-out),
            filter var(--duration-quick) var(--ease-smooth-out);
        will-change: transform, opacity, filter;
    }

    [data-image-choice-item] :deep([role='radio']) {
        font-size: var(--wheel-item-font-size);
    }

    [data-image-choice-echo] {
        font-size: var(--wheel-item-font-size);
    }
</style>
