<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiSkeleton',
    });

    import { cva, type VariantProps } from 'class-variance-authority';
    import type { HTMLAttributes } from 'vue';
    import { computed } from 'vue';

    import { cn } from '@/lib/utils';

    const skeletonVariants = cva('t-status-pulse bg-surface-sunken', {
        variants: {
            shape: {
                line: 'h-4 w-full rounded-xs',
                control: 'h-9 w-full rounded-control',
                card: 'h-24 w-full rounded-card',
                circle: 'size-8 rounded-full',
            },
        },
        defaultVariants: {
            shape: 'line',
        },
    });

    type SkeletonVariants = VariantProps<typeof skeletonVariants>;

    const props = withDefaults(
        defineProps<{
            shape?: NonNullable<SkeletonVariants['shape']>;
            class?: HTMLAttributes['class'];
        }>(),
        {
            shape: 'line',
            class: '',
        }
    );

    const resolvedClass = computed(() => cn(skeletonVariants({ shape: props.shape }), props.class));
</script>

<template>
    <div data-slot="skeleton" aria-hidden="true" :class="resolvedClass" />
</template>
