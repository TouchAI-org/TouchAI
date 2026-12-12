<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import { cva } from 'class-variance-authority';
    import type { HTMLAttributes } from 'vue';

    import { cn } from '@/lib/utils';

    /*
     * Native window control (DESIGN.md § 5).
     *
     * A minimize/maximize/close affordance that lives in the window chrome, so it must
     * opt out of the drag region the surrounding header owns and keep the square
     * full-height geometry the OS expects. `close` carries the danger hover tone.
     */
    defineOptions({
        name: 'UiWindowControlButton',
        inheritAttrs: false,
    });

    const props = withDefaults(
        defineProps<{
            /** Accessible name, supplied by the caller because it changes with window state. */
            label: string;
            tone?: 'default' | 'close';
            disabled?: boolean;
            class?: HTMLAttributes['class'];
        }>(),
        {
            tone: 'default',
            disabled: false,
            class: '',
        }
    );

    const windowControlVariants = cva(
        'grid h-full w-11 place-items-center text-text-tertiary outline-none transition-colors focus-visible:bg-focus-surface focus-visible:text-text-heading',
        {
            variants: {
                tone: {
                    default: 'hover:bg-surface-hover hover:text-text-heading',
                    close: 'hover:bg-control-danger-hover hover:text-text-inverse',
                },
            },
            defaultVariants: {
                tone: 'default',
            },
        }
    );
</script>

<template>
    <button
        v-bind="$attrs"
        type="button"
        data-focus-managed
        data-tauri-drag-region="false"
        :aria-label="props.label"
        :disabled="props.disabled"
        :class="cn(windowControlVariants({ tone: props.tone }), props.class)"
    >
        <slot />
    </button>
</template>
