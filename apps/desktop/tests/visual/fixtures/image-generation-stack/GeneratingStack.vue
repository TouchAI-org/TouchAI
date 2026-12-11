<script setup lang="ts">
    import { computed } from 'vue';

    import { t } from '@/i18n';
    import GeneratedImageGrid from '@/views/SearchView/components/ConversationPanel/components/GeneratedImageGrid.vue';

    /*
     * The generating stack is the state a message only shows while a request is in
     * flight, so no story reaches it through the assembled app. Rendering the grid
     * on its own keeps the fixture free of message plumbing while still covering the
     * layout, the card edges and the per-card animation.
     */
    const props = withDefaults(defineProps<{ count?: number }>(), { count: 3 });

    const parts = computed(() =>
        Array.from({ length: props.count }, (_, index) => ({
            key: `image:${index}`,
            type: 'image' as const,
            status: 'generating' as const,
            statusText: t('imageGeneration.generating'),
        }))
    );
</script>

<template>
    <div class="p-6">
        <div data-testid="message-column" class="w-full max-w-2xl">
            <GeneratedImageGrid :parts="parts" :is-streaming="true" />
        </div>
    </div>
</template>
