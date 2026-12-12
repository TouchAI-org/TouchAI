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
    const allPending = computed(() => props.parts.every((part) => !part.asset));
    const pendingPart = computed(() => props.parts.find((part) => !part.asset));
    const pendingStatus = computed(() => pendingPart.value?.status ?? 'generating');
    const pendingText = computed(
        () =>
            pendingPart.value?.statusText ??
            t(`imageGeneration.${pendingStatus.value}` as 'imageGeneration.generating')
    );
    /*
     * A deck, not a pile: the front card carries the animation and the two behind it
     * only show their edges, so the count stays readable without four canvases
     * breathing over each other.
     */
    const MAX_STACK_LAYERS = 3;
    const stackCards = computed(() =>
        props.parts.slice(0, MAX_STACK_LAYERS).map((part, index) => ({ key: part.key, index }))
    );
    const backCards = computed(() => stackCards.value.filter((card) => card.index > 0));
    const hiddenCount = computed(() => count.value - stackCards.value.length);
</script>

<template>
    <div v-if="allPending" data-image-generation-stack class="w-80 max-w-full pt-5">
        <!-- The deck stays where the finished grid will be instead of centring. -->
        <div class="relative">
            <div
                data-image-generation-stack-layer="0"
                class="relative z-10 overflow-hidden rounded-panel border border-border-subtle bg-card-sunken"
            >
                <ImageGeneration
                    :status="pendingStatus"
                    :status-text="pendingText"
                    :show-status="false"
                    :interactive="false"
                    size="fluid"
                    :label="pendingText"
                    retryable
                    @retry="emit('retryImage')"
                />
                <span
                    v-if="hiddenCount > 0"
                    data-image-generation-count
                    aria-hidden="true"
                    class="pointer-events-none absolute top-2 right-2 rounded-badge bg-background/80 px-2 py-0.5 font-mono text-caption text-muted-foreground tabular-nums"
                >
                    {{ count }}
                </span>
            </div>
            <div
                v-for="card in backCards"
                :key="card.key"
                :data-image-generation-stack-layer="card.index"
                aria-hidden="true"
                class="absolute inset-0 origin-top rounded-panel border border-border-subtle bg-card-sunken"
                :style="{
                    transform: `translateY(calc(var(--spacing) * -${card.index * 2.5})) scale(${1 - card.index * 0.04})`,
                    opacity: 1 - card.index * 0.2,
                }"
            />
        </div>
        <p
            role="status"
            aria-live="polite"
            class="mt-2 text-center font-serif text-caption text-message-muted"
        >
            <span class="t-text-shimmer">{{ pendingText }}</span>
        </p>
    </div>
    <div
        v-else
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
        v-if="!allPending && pendingPart"
        role="status"
        aria-live="polite"
        class="mt-2 text-center font-serif text-caption text-message-muted"
    >
        <span class="t-text-shimmer">{{ pendingText }}</span>
    </p>
</template>
