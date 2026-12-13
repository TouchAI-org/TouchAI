<script setup lang="ts">
    import { computed } from 'vue';

    import type { ModelAssetReference } from '@/app/api/models/operations';
    import ImageGeneration from '@/components/ui/image-generation/ImageGeneration.vue';
    import { t } from '@/i18n';

    import GeneratedImage from '../../GeneratedImage.vue';
    import type { RenderedMessagePart } from './messageParts';

    type ImagePart = Extract<RenderedMessagePart, { type: 'image' }>;

    const props = defineProps<{
        parts: ImagePart[];
        gallery?: ModelAssetReference[];
        isStreaming: boolean;
    }>();
    const emit = defineEmits<{ retryImage: [] }>();

    const count = computed(() => props.parts.length);
    const columns = computed(() => (count.value === 3 || count.value >= 5 ? 3 : 2));
    const pendingPart = computed(() => props.parts.find((part) => !part.asset));
    const pendingStatus = computed(() => pendingPart.value?.status ?? 'generating');
    const pendingText = computed(
        () =>
            pendingPart.value?.statusText ??
            t(`imageGeneration.${pendingStatus.value}` as 'imageGeneration.generating')
    );
</script>

<template>
    <div
        data-generated-image-grid
        :data-count="count"
        :data-columns="columns"
        class="grid w-full max-w-(--container-image-grid) gap-2"
        :class="columns === 3 ? 'grid-cols-3' : 'grid-cols-2'"
    >
        <div v-for="part in parts" :key="part.key" class="min-w-0">
            <GeneratedImage
                v-if="part.asset"
                :asset="part.asset"
                :gallery="gallery"
                :gallery-index="part.galleryIndex"
                :live="isStreaming"
                in-grid
                @retry="emit('retryImage')"
            />
            <ImageGeneration
                v-else
                :status="part.status ?? 'generating'"
                :status-text="part.statusText"
                :show-status="false"
                :interactive="false"
                size="fluid"
                :label="part.statusText ?? t('imageGeneration.generating')"
            />
        </div>
    </div>
    <p
        v-if="pendingPart"
        role="status"
        aria-live="polite"
        class="mt-2 text-center font-serif text-caption text-message-muted"
    >
        <span class="t-text-shimmer">{{ pendingText }}</span>
    </p>
</template>
