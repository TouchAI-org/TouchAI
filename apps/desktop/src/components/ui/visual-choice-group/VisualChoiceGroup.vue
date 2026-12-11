<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts" generic="T extends string">
    defineOptions({
        name: 'UiVisualChoiceGroup',
    });

    import { useMotion } from '@composables/useMotion';
    import { motion } from 'motion-v';
    import { RadioGroupItem, RadioGroupRoot } from 'reka-ui';
    import type { HTMLAttributes } from 'vue';
    import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';

    import { cn } from '@/lib/utils';

    import type { VisualChoiceOption } from './types';

    /*
     * Warm-grey tray + gliding elevated plate (DESIGN.md § 5.5):
     * - The tray is one warm-grey step above the paper (`bg-surface-track`) and paints
     *   no border of its own, so a tray inside a bordered card never reads as a second
     *   frame; the white plate is the only raised surface inside it.
     * - Concentric gliding card (`16px - 6px = 10px` `rounded-control bg-surface-elevated shadow-control`)
     * - Zero nested inner illustration borders, zero bold font-weight jump on selection.
     * - Equal-width container-responsive grid; the parent owns the available width.
     */

    const props = withDefaults(
        defineProps<{
            options: readonly VisualChoiceOption<T>[];
            ariaLabel?: string;
            disabled?: boolean;
            imageSize?: 'fluid' | 'compact';
            class?: HTMLAttributes['class'];
        }>(),
        {
            ariaLabel: undefined,
            disabled: false,
            imageSize: 'fluid',
            class: '',
        }
    );

    const model = defineModel<T>({ required: true });
    const { choreography } = useMotion();

    const trayRef = ref<HTMLDivElement | null>(null);
    const indicator = ref({ x: 0, y: 0, width: 0, height: 0 });
    const ready = ref(false);
    let resizeObserver: ResizeObserver | null = null;

    const indicatorTransition = computed(() => choreography.value.indicator);

    function syncIndicator() {
        const tray = trayRef.value;
        if (!tray) return;
        const buttons = [...tray.querySelectorAll<HTMLElement>('[role="radio"]')];
        const activeIndex = props.options.findIndex((option) => option.value === model.value);
        const activeButton = buttons[activeIndex];
        if (!activeButton) return;
        indicator.value = {
            x: activeButton.offsetLeft,
            y: activeButton.offsetTop,
            width: activeButton.offsetWidth,
            height: activeButton.offsetHeight,
        };
        ready.value = true;
    }

    watch(
        () => [model.value, props.options.map((o) => `${o.value}:${o.label}`).join('|')],
        () => {
            void nextTick(syncIndicator);
        },
        { flush: 'post' }
    );

    onMounted(() => {
        void nextTick(syncIndicator);
        if (trayRef.value && typeof ResizeObserver !== 'undefined') {
            resizeObserver = new ResizeObserver(syncIndicator);
            resizeObserver.observe(trayRef.value);
        }
    });

    onBeforeUnmount(() => {
        resizeObserver?.disconnect();
        resizeObserver = null;
    });

    function handleKeydown(event: KeyboardEvent) {
        if (props.disabled) return;
        const delta =
            event.key === 'ArrowRight' || event.key === 'ArrowDown'
                ? 1
                : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
                  ? -1
                  : 0;
        if (!delta) return;
        event.preventDefault();
        event.stopPropagation();
        const enabledOptions = props.options.filter((o) => !o.disabled);
        if (enabledOptions.length === 0) return;
        const currentIndex = enabledOptions.findIndex((o) => o.value === model.value);
        const nextIndex =
            (Math.max(0, currentIndex) + delta + enabledOptions.length) % enabledOptions.length;
        const nextOption = enabledOptions[nextIndex]!;
        model.value = nextOption.value;
        void nextTick(() => {
            const targetIndex = props.options.findIndex((o) => o.value === nextOption.value);
            const buttons = trayRef.value?.querySelectorAll<HTMLElement>('[role="radio"]');
            buttons?.[targetIndex]?.focus();
        });
    }
</script>

<template>
    <div
        ref="trayRef"
        data-slot="visual-choice-group"
        :class="
            cn('t-visual-choice-tray relative rounded-panel bg-surface-track p-1.5', props.class)
        "
        @keydown.capture="handleKeydown"
    >
        <RadioGroupRoot
            v-model="model"
            orientation="horizontal"
            :disabled="disabled"
            :aria-label="ariaLabel"
            :data-choice-count="options.length"
            class="t-visual-choice-grid relative"
            :style="{ '--choice-cols': Math.max(1, options.length) }"
        >
            <motion.div
                v-if="ready"
                aria-hidden="true"
                data-visual-choice-indicator
                :initial="false"
                :animate="{
                    x: indicator.x,
                    y: indicator.y,
                    width: indicator.width,
                    height: indicator.height,
                }"
                :transition="indicatorTransition"
                class="pointer-events-none absolute top-0 left-0 rounded-control bg-surface-elevated shadow-control"
            />
            <RadioGroupItem
                v-for="option in options"
                :key="option.value"
                data-focus-managed
                :value="option.value"
                :disabled="disabled || option.disabled"
                :aria-label="option.label"
                :data-testid="option.testId"
                class="t-press group relative z-10 flex flex-col items-center gap-2 rounded-control px-2.5 pt-2 pb-2.5 text-center text-compact leading-5 font-medium text-text-secondary transition-colors outline-none focus-visible:bg-focus-surface enabled:cursor-pointer enabled:hover:text-text-heading disabled:cursor-not-allowed disabled:opacity-60 aria-checked:text-text-heading"
            >
                <span
                    v-if="option.image"
                    :class="
                        cn(
                            'block w-full overflow-hidden rounded-control-sm bg-transparent p-0.5',
                            imageSize === 'compact' && 'max-w-32'
                        )
                    "
                >
                    <img
                        :src="option.image"
                        alt=""
                        width="160"
                        height="120"
                        class="block h-auto w-full rounded-control-sm"
                    />
                </span>
                <slot name="item" :option="option" :selected="model === option.value">
                    <span class="truncate">{{ option.label }}</span>
                </slot>
            </RadioGroupItem>
        </RadioGroupRoot>
    </div>
</template>
