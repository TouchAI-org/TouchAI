<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiStatusPill',
    });

    import { cva, type VariantProps } from 'class-variance-authority';
    import type { HTMLAttributes } from 'vue';
    import { computed } from 'vue';

    import { cn } from '@/lib/utils';

    /*
     * One status treatment for tool calls, bash panels and resolved approvals.
     *
     * The tone names describe the outcome, not the colour, so a failed tool and a
     * rejected approval cannot end up as two different reds. `appearance="text"`
     * is for headers that only have room for coloured text; it uses exactly the
     * same tone map.
     */
    const statusPillVariants = cva(
        'inline-flex items-center gap-1 whitespace-nowrap font-serif font-medium',
        {
            variants: {
                appearance: {
                    pill: 'rounded-full px-1.5 py-0.5 text-caption leading-tight',
                    text: 'text-caption leading-tight',
                },
                tone: {
                    running: '',
                    success: '',
                    warning: '',
                    danger: '',
                    neutral: '',
                },
            },
            compoundVariants: [
                {
                    appearance: 'pill',
                    tone: 'running',
                    class: 'bg-status-running-surface text-status-running',
                },
                {
                    appearance: 'pill',
                    tone: 'success',
                    class: 'bg-status-success-surface text-status-success',
                },
                {
                    appearance: 'pill',
                    tone: 'warning',
                    class: 'bg-status-warning-surface text-status-warning',
                },
                {
                    appearance: 'pill',
                    tone: 'danger',
                    class: 'bg-status-danger-surface text-status-danger',
                },
                {
                    appearance: 'pill',
                    tone: 'neutral',
                    class: 'bg-status-neutral-surface text-status-neutral',
                },
                { appearance: 'text', tone: 'running', class: 'text-status-running' },
                { appearance: 'text', tone: 'success', class: 'text-status-success' },
                { appearance: 'text', tone: 'warning', class: 'text-status-warning' },
                { appearance: 'text', tone: 'danger', class: 'text-status-danger' },
                { appearance: 'text', tone: 'neutral', class: 'text-status-neutral' },
            ],
            defaultVariants: {
                appearance: 'pill',
                tone: 'neutral',
            },
        }
    );

    type StatusPillVariants = VariantProps<typeof statusPillVariants>;

    interface Props {
        tone?: NonNullable<StatusPillVariants['tone']>;
        appearance?: NonNullable<StatusPillVariants['appearance']>;
        /** Renders the shared breathing dot, for states that are still in progress. */
        pulse?: boolean;
        class?: HTMLAttributes['class'];
    }

    const props = withDefaults(defineProps<Props>(), {
        tone: 'neutral',
        appearance: 'pill',
        pulse: false,
        class: '',
    });

    const resolvedClass = computed(() =>
        cn(statusPillVariants({ appearance: props.appearance, tone: props.tone }), props.class)
    );
</script>

<template>
    <span data-slot="status-pill" :data-tone="props.tone" :class="resolvedClass">
        <span
            v-if="pulse"
            aria-hidden="true"
            class="t-status-pulse size-1.5 rounded-full bg-current"
        />
        <slot />
    </span>
</template>
