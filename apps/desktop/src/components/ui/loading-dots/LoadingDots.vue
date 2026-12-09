<script setup lang="ts">
    import { useMotion } from '@/composables/useMotion';

    defineProps<{ label: string }>();
    const { reducedMotion, windowVisible } = useMotion();
</script>

<template>
    <div
        role="status"
        :aria-label="label"
        data-slot="loading-dots"
        :data-animated="!reducedMotion && windowVisible"
        class="flex h-6 items-center gap-1 text-message-muted"
    >
        <span
            v-for="index in 3"
            :key="index"
            aria-hidden="true"
            class="t-status-pulse size-0.75 rounded-full bg-current"
            :style="{ animationDelay: `calc(var(--duration-quick) * ${index - 1})` }"
        />
    </div>
</template>

<style scoped>
    [data-animated='false'] .t-status-pulse {
        animation: none;
    }
</style>
