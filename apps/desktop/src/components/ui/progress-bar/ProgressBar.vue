<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiProgressBar',
    });

    import type { HTMLAttributes } from 'vue';
    import { computed } from 'vue';

    import { cn } from '@/lib/utils';

    const props = withDefaults(
        defineProps<{
            value?: number;
            max?: number;
            label?: string;
            showPercentage?: boolean;
            size?: 'sm' | 'md';
            class?: HTMLAttributes['class'];
        }>(),
        {
            value: 0,
            max: 100,
            label: undefined,
            showPercentage: false,
            size: 'md',
            class: '',
        }
    );

    const clamped = computed(() => {
        const safeMax = props.max > 0 ? props.max : 100;
        const pct = (props.value / safeMax) * 100;
        return Math.max(0, Math.min(100, pct));
    });
</script>

<template>
    <div data-slot="progress-bar" :class="cn('w-full', props.class)">
        <div
            :class="
                cn(
                    'w-full overflow-hidden rounded-full bg-surface-sunken',
                    size === 'sm' ? 'h-1.5' : 'h-2'
                )
            "
            role="progressbar"
            :aria-label="label"
            :aria-valuenow="Math.round(clamped)"
            :aria-valuemin="0"
            :aria-valuemax="100"
        >
            <div
                class="t-progress h-full rounded-full bg-control"
                :style="{ width: `${clamped}%` }"
            />
        </div>
        <div
            v-if="showPercentage"
            class="mt-2 text-right text-caption font-medium text-text-secondary tabular-nums"
        >
            {{ Math.round(clamped) }}%
        </div>
    </div>
</template>
