<script setup lang="ts">
    import { computed } from 'vue';

    import type { ModelAssetReference } from '@/app/api/models/operations';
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
        <GeneratedImage
            v-for="part in parts"
            :key="part.key"
            :asset="part.asset"
            :status="part.status ?? 'generating'"
            :status-text="part.statusText"
            :gallery="gallery"
            :gallery-index="part.galleryIndex"
            :live="isStreaming"
            in-grid
            @retry="emit('retryImage')"
        />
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
