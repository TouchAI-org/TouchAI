<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import { cva } from 'class-variance-authority';
    import type { HTMLAttributes } from 'vue';

    import { cn } from '@/lib/utils';

    /*
     * Shortcut capture field (DESIGN.md § 3.3).
     *
     * A readonly text input whose value comes from key capture, never from typing, so the
     * primitive owns the geometry and the capture state instead of each settings row
     * repeating a raw `<input>`. `inline` sits inside a dropdown trigger; `field` is the
     * bordered row of the search shortcut table.
     *
     * Events stay on the caller through `inheritAttrs`: capture, focus and selection
     * handling differ per surface and are not part of this contract.
     */
    defineOptions({
        name: 'UiShortcutCaptureField',
        inheritAttrs: false,
    });

    const props = withDefaults(
        defineProps<{
            /** Rendered shortcut label; the field is readonly and never emits a value. */
            displayValue?: string;
            placeholder?: string;
            disabled?: boolean;
            /** Capture state, only styled by the `field` variant. */
            state?: 'idle' | 'capturing' | 'error';
            variant?: 'inline' | 'field';
            class?: HTMLAttributes['class'];
        }>(),
        {
            displayValue: '',
            placeholder: undefined,
            disabled: false,
            state: 'idle',
            variant: 'inline',
            class: '',
        }
    );

    const captureFieldVariants = cva('select-none', {
        variants: {
            variant: {
                inline: 'shortcut-capture-input min-w-0 flex-1 cursor-pointer bg-transparent text-center text-dense outline-none disabled:cursor-wait',
                field: 'shortcut-capture-input w-full rounded-control border px-9 py-2 text-center text-xs shadow-none [box-shadow:none] transition-colors focus:shadow-none focus:[box-shadow:none] focus:outline-none',
            },
            state: {
                idle: '',
                capturing: '',
                error: '',
            },
        },
        compoundVariants: [
            {
                variant: 'field',
                state: 'idle',
                class: 'border-transparent bg-surface-sunken text-text-heading hover:bg-surface-active',
            },
            {
                variant: 'field',
                state: 'capturing',
                class: 'border-transparent bg-focus-surface text-text-heading',
            },
            {
                variant: 'field',
                state: 'error',
                class: 'border-border-danger bg-status-danger-surface text-status-danger',
            },
        ],
        defaultVariants: {
            variant: 'inline',
            state: 'idle',
        },
    });
</script>

<template>
    <input
        v-bind="$attrs"
        type="text"
        readonly
        :value="props.displayValue"
        :placeholder="props.placeholder"
        :disabled="props.disabled"
        :class="
            cn(captureFieldVariants({ variant: props.variant, state: props.state }), props.class)
        "
    />
</template>
