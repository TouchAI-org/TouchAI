<script setup lang="ts">
    import { nextTick, provide, ref } from 'vue';

    import {
        type ModelAssetReference,
        type ModelOperationsApi,
        modelOperationsKey,
    } from '@/app/api/models/operations';
    import { imagePreviewBoundaryKey } from '@/components/ui/image-preview/useImagePreview';
    import ConversationToolbar from '@/views/SearchView/components/ConversationPanel/components/ConversationToolbar.vue';
    import GeneratedImage from '@/views/SearchView/components/GeneratedImage.vue';

    withDefaults(defineProps<{ width?: number; count?: number }>(), { width: 750, count: 3 });
    const surface = ref<HTMLElement | null>(null);
    const controlsTarget = ref<HTMLElement | null>(null);
    const previewOpen = ref(false);
    const assets: ModelAssetReference[] = ['square', 'portrait', 'landscape'].map((key) => ({
        key,
        name: `${key}.png`,
        mediaType: 'image/png',
        size: 1,
    }));
    function source(key: string, bounded: boolean) {
        const width = key === 'portrait' ? 768 : 1024;
        const height = key === 'landscape' ? 768 : 1024;
        const scale = bounded ? 512 / Math.max(width, height) : 1;
        return `data:image/svg+xml,${encodeURIComponent(
            `<svg xmlns="http://www.w3.org/2000/svg" width="${width * scale}" height="${height * scale}" viewBox="0 0 1024 1024"><rect width="1024" height="1024" fill="#e0cdb1"/><circle cx="512" cy="512" r="320" fill="#4b7182"/><path d="M0 0L1024 1024M1024 0L0 1024" stroke="#fff" stroke-width="24"/></svg>`
        )}`;
    }
    async function unavailable(): Promise<never> {
        throw new Error('This fixture only previews generated images.');
    }
    provide(modelOperationsKey, {
        decision: unavailable,
        embedding: unavailable,
        rerank: unavailable,
        image: unavailable,
        preview: async (asset, variant = 'bounded') => source(asset.key, variant === 'bounded'),
        saveOriginal: unavailable,
        copyOriginal: async () => {},
    } satisfies ModelOperationsApi);
    provide(imagePreviewBoundaryKey, {
        element: surface,
        controlsTarget,
        topInset: ref(48),
        prepare: async () => {
            previewOpen.value = true;
            await nextTick();
        },
        release: () => {
            previewOpen.value = false;
        },
    });
    const noop = async () => {};
</script>

<template>
    <div class="p-6">
        <div
            ref="surface"
            data-image-preview-surface
            data-message-id="generated-preview"
            class="relative overflow-hidden rounded-panel bg-search-surface"
            :style="{ width: `${width}px`, maxWidth: '100%', height: '660px' }"
        >
            <div class="relative isolate h-full">
                <ConversationToolbar
                    :is-pinned="false"
                    :history-open="false"
                    :preview-open="previewOpen"
                    :start-dragging="noop"
                />
                <div
                    data-testid="preview-conversation-content"
                    class="relative h-full overflow-y-auto bg-search-surface"
                >
                    <div v-if="count > 1" class="grid grid-cols-3 gap-2 px-6 pt-16">
                        <GeneratedImage
                            v-for="(asset, index) in assets.slice(0, count)"
                            :key="asset.key"
                            :asset="asset"
                            :gallery="assets.slice(0, count)"
                            :gallery-index="index"
                            in-grid
                        />
                    </div>
                    <div v-else class="px-6 pt-16">
                        <GeneratedImage :asset="assets[0]" :gallery="assets.slice(0, count)" />
                    </div>
                </div>
            </div>
        </div>
    </div>
</template>
