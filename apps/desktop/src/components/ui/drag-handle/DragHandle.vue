<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import { cva } from 'class-variance-authority';
    import type { HTMLAttributes } from 'vue';

    import { cn } from '@/lib/utils';

    /*
     * Drag handle (DESIGN.md § 5).
     *
     * A six-dot grip that lifts a row in a reorderable list. `plain` is the borderless
     * 24px grip used inside a settings row; `raised` is the 32px bordered grip used by the
     * model chain cards. Keyboard reordering stays on the caller, so this primitive only
     * owns the geometry, the grip glyph and the grab affordance.
     */
    defineOptions({
        name: 'UiDragHandle',
        inheritAttrs: false,
    });

    const props = withDefaults(
        defineProps<{
            size?: 'sm' | 'md';
            tone?: 'plain' | 'raised';
            disabled?: boolean;
            /** Accessible name for the grip; the caller supplies the localized action. */
            label?: string;
            class?: HTMLAttributes['class'];
        }>(),
        {
            size: 'sm',
            tone: 'plain',
            disabled: false,
            label: undefined,
            class: '',
        }
    );

    const dragHandleVariants = cva(
        'inline-flex shrink-0 cursor-grab items-center justify-center transition-colors active:cursor-grabbing disabled:cursor-default',
        {
            variants: {
                size: {
                    sm: 'size-6 rounded-badge',
                    md: 'h-8 w-8 rounded-control-sm',
                },
                tone: {
                    plain: 'text-text-tertiary hover:bg-surface-hover hover:text-text-secondary',
                    raised: 'border border-border bg-surface-raised text-text-tertiary hover:border-border hover:text-text-primary',
                },
            },
            defaultVariants: {
                size: 'sm',
                tone: 'plain',
            },
        }
    );

    const gripDotVariants = cva('rounded-full bg-current', {
        variants: {
            size: {
                sm: 'size-1',
                md: 'size-0.75',
            },
        },
        defaultVariants: {
            size: 'sm',
        },
    });
</script>

<template>
    <button
        v-bind="$attrs"
        type="button"
        :aria-label="props.label"
        :disabled="props.disabled"
        data-slot="drag-handle"
        :class="cn(dragHandleVariants({ size: props.size, tone: props.tone }), props.class)"
    >
        <span class="grid grid-cols-2 gap-0.5" aria-hidden="true">
            <span v-for="dot in 6" :key="dot" :class="gripDotVariants({ size: props.size })" />
        </span>
    </button>
</template>
