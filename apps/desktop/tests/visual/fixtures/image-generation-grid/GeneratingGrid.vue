<script setup lang="ts">
    import { computed, provide } from 'vue';

    import { type ModelOperationsApi, modelOperationsKey } from '@/app/api/models/operations';
    import { t } from '@/i18n';
    import GeneratedImageGrid from '@/views/SearchView/components/ConversationPanel/components/GeneratedImageGrid.vue';

    /*
     * The generating grid is the state a message only shows while a request is in
     * flight, so no story reaches it through the assembled app. Rendering the grid
     * on its own keeps the fixture free of message plumbing while still covering the
     * final layout and the per-cell animation.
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

    async function unavailable(): Promise<never> {
        throw new Error('This fixture only shows pending images.');
    }
    provide(modelOperationsKey, {
        decision: unavailable,
        embedding: unavailable,
        rerank: unavailable,
        image: unavailable,
        preview: unavailable,
        saveOriginal: unavailable,
        copyOriginal: unavailable,
    } satisfies ModelOperationsApi);
</script>

<template>
    <div class="p-6">
        <div data-testid="message-column" class="w-full max-w-2xl">
            <GeneratedImageGrid :parts="parts" :is-streaming="true" />
        </div>
    </div>
</template>
