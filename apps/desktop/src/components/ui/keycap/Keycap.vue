<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiKeycap',
    });

    import { cva, type VariantProps } from 'class-variance-authority';
    import type { HTMLAttributes } from 'vue';
    import { computed } from 'vue';

    import { cn } from '@/lib/utils';

    /*
     * Unified keyboard shortcut keycap primitive (DESIGN.md § 3.1):
     * Always rendered in `--font-mono` with tabular numerals for crisp key scanning.
     */
    const keycapVariants = cva(
        'inline-flex shrink-0 items-center justify-center font-mono leading-none font-normal whitespace-nowrap tabular-nums select-none',
        {
            variants: {
                tone: {
                    default:
                        'hairline-outline outline-border-subtle bg-keycap text-keycap-foreground',
                    subtle: 'bg-shortcut-keycap text-text-secondary',
                    neutral: 'bg-surface-neutral text-text-secondary',
                    inverted: 'bg-keycap-inverse text-text-inverse',
                },
                size: {
                    sm: 'h-5 min-w-5 rounded-badge px-1.5 text-dense',
                    md: 'h-6 min-w-7 rounded-badge px-2 text-xs',
                },
            },
            defaultVariants: {
                tone: 'default',
                size: 'sm',
            },
        }
    );

    type KeycapVariants = VariantProps<typeof keycapVariants>;

    interface Props {
        tone?: NonNullable<KeycapVariants['tone']>;
        size?: NonNullable<KeycapVariants['size']>;
        class?: HTMLAttributes['class'];
    }

    const props = withDefaults(defineProps<Props>(), {
        tone: 'default',
        size: 'sm',
        class: '',
    });

    const resolvedClass = computed(() =>
        cn(keycapVariants({ tone: props.tone, size: props.size }), props.class)
    );
</script>

<template>
    <kbd data-slot="keycap" :class="resolvedClass">
        <slot />
    </kbd>
</template>
