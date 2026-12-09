<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->
<script setup lang="ts">
    import type { AppIconName } from '@components/appIconMap';
    import EmptyState from '@components/EmptyState.vue';
    import MotionContent from '@components/MotionContent.vue';
    import { Card } from '@components/ui/card';

    defineProps<{ title: string; icon?: AppIconName; description?: string }>();
</script>

<template>
    <Card
        class="w-7/10 self-start wrap-anywhere"
        role="group"
        :aria-label="title"
        :padding="$slots.default ? 'roomy' : 'none'"
    >
        <template v-if="$slots.default">
            <slot />
            <div v-if="$slots.actions" class="mt-4 flex flex-wrap items-center gap-2">
                <slot name="actions" />
            </div>
        </template>
        <MotionContent v-else :content-key="title" resize>
            <EmptyState
                data-reply-empty
                :title="title"
                :icon="icon"
                :description="description"
                size="compact"
            >
                <template v-if="$slots.actions" #actions><slot name="actions" /></template>
            </EmptyState>
        </MotionContent>
    </Card>
</template>

<style scoped>
    @reference '@styles/tailwind.css';

    [data-reply-empty] {
        @apply py-10;
        --reply-scale: calc(var(--text-reading) / var(--text-base));
        --reply-step: calc(var(--spacing) * var(--reply-scale));
        --reply-small: calc(var(--text-sm) * var(--reply-scale));
        --reply-control-radius: calc(var(--radius-control) * var(--reply-scale));
        --reply-panel-radius: calc(var(--radius-panel) * var(--reply-scale));
    }

    [data-reply-empty] > :deep(*) {
        --spacing: var(--reply-step);
        --text-sm: var(--reply-small);
        --radius-control: var(--reply-control-radius);
        --radius-panel: var(--reply-panel-radius);
    }

    [data-reply-empty] > :deep(p:first-of-type) {
        @apply font-serif text-reading leading-relaxed font-semibold;
    }
</style>
