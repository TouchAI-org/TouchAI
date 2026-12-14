<script setup lang="ts">
    import { computed } from 'vue';

    import type { ModelAssetReference } from '@/app/api/models/operations';
    import {
        type ImageLoadingPattern,
        imageLoadingPatterns,
    } from '@/components/ui/image-generation/effects';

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
    const assignedPatterns = new Map<string, ImageLoadingPattern>();
    function nextPattern(): ImageLoadingPattern {
        const active = new Set(assignedPatterns.values());
        for (let attempt = 0; attempt < imageLoadingPatterns.length; attempt++) {
            const pattern =
                imageLoadingPatterns[Math.floor(Math.random() * imageLoadingPatterns.length)]!;
            if (!active.has(pattern)) return pattern;
        }
        return imageLoadingPatterns[Math.floor(Math.random() * imageLoadingPatterns.length)]!;
    }
    const patterns = computed(() => {
        const keys = new Set(props.parts.map((part) => part.key));
        for (const key of assignedPatterns.keys()) {
            if (!keys.has(key)) assignedPatterns.delete(key);
        }
        return props.parts.map((part) => {
            let pattern = assignedPatterns.get(part.key);
            if (!pattern) {
                pattern = nextPattern();
                assignedPatterns.set(part.key, pattern);
            }
            return pattern;
        });
    });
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
            v-for="(part, index) in parts"
            :key="part.key"
            :asset="part.asset"
            :status="part.status ?? 'generating'"
            :status-text="part.statusText"
            :effect-pattern="patterns[index]"
            :gallery="gallery"
            :gallery-index="part.galleryIndex"
            :live="isStreaming"
            in-grid
            @retry="emit('retryImage')"
        />
    </div>
</template>
