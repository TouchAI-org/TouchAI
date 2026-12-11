<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import { useMotion } from '@composables/useMotion';
    import { motion } from 'motion-v';
    import {
        computed,
        type HTMLAttributes,
        nextTick,
        onBeforeUnmount,
        onMounted,
        ref,
        watch,
    } from 'vue';

    import { cn } from '@/lib/utils';

    defineOptions({
        name: 'UiSegmentedControl',
        inheritAttrs: false,
    });

    interface Option {
        value: string;
        label: string;
        disabled?: boolean;
    }

    const props = withDefaults(
        defineProps<{
            options: Option[];
            ariaLabel?: string;
            disabled?: boolean;
            class?: HTMLAttributes['class'];
        }>(),
        {
            ariaLabel: undefined,
            disabled: false,
            class: '',
        }
    );

    const model = defineModel<string>({ required: true });
    const { choreography } = useMotion();
    const indicatorTransition = computed(() => choreography.value.indicator);
    const rootRef = ref<HTMLDivElement | null>(null);
    const indicator = ref({ x: 0, width: 0 });
    const ready = ref(false);
    let resizeObserver: ResizeObserver | null = null;

    function syncIndicator() {
        const root = rootRef.value;
        if (!root) return;
        const buttons = [...root.querySelectorAll<HTMLButtonElement>('button')];
        const activeIndex = props.options.findIndex((option) => option.value === model.value);
        const activeButton = buttons[activeIndex];
        if (!activeButton) return;
        indicator.value = { x: activeButton.offsetLeft, width: activeButton.offsetWidth };
        ready.value = true;
    }

    watch(
        () => [
            model.value,
            // 标签原地互换时 value 与根宽不变，只有标签串能提示需要重新测量。
            props.options.map((option) => `${option.value}\u0000${option.label}`).join('|'),
        ],
        () => {
            void nextTick(syncIndicator);
        },
        { flush: 'post' }
    );

    onMounted(() => {
        void nextTick(syncIndicator);
        if (rootRef.value && typeof ResizeObserver !== 'undefined') {
            resizeObserver = new ResizeObserver(syncIndicator);
            resizeObserver.observe(rootRef.value);
        }
    });

    onBeforeUnmount(() => {
        resizeObserver?.disconnect();
        resizeObserver = null;
    });

    function select(option: Option) {
        if (props.disabled || option.disabled) return;
        model.value = option.value;
    }
</script>

<template>
    <div
        ref="rootRef"
        v-bind="$attrs"
        role="group"
        :aria-label="ariaLabel"
        :class="
            cn(
                'relative inline-flex shrink-0 items-center overflow-hidden rounded-control-sm bg-surface-track p-0.5',
                props.class
            )
        "
    >
        <motion.span
            v-if="ready"
            data-segmented-control-indicator
            :initial="false"
            :animate="{ x: indicator.x, width: indicator.width }"
            :transition="indicatorTransition"
            class="pointer-events-none absolute top-0.5 bottom-0.5 left-0 bg-surface-elevated shadow-control"
        />
        <button
            v-for="option in options"
            :key="option.value"
            data-segmented-control-item
            type="button"
            :aria-pressed="model === option.value"
            :aria-disabled="disabled || option.disabled || undefined"
            :disabled="disabled || option.disabled"
            :class="
                cn(
                    'relative z-10 px-2 py-0.5 text-compact text-settings-text transition-colors disabled:cursor-not-allowed disabled:opacity-60'
                )
            "
            @click="select(option)"
        >
            {{ option.label }}
        </button>
    </div>
</template>

<style scoped>
    /*
     * The 8px outer compact control includes its 1px border. Inside that border,
     * the child is inset by 2px, so its concentric radius is
     * 8px - 2px - 1px = 5px.
     */
    [data-segmented-control-indicator],
    [data-segmented-control-item] {
        border-radius: calc(var(--radius-control-sm) - var(--spacing) / 2 - 1px);
    }
</style>
