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
    /* One card per requested image, so the stack reads as "four are coming". */
    const stackCards = computed(() =>
        props.parts.map((part, index) => ({
            key: part.key,
            index,
            offset: index * 5,
            rotation: index * 1.2,
        }))
    );
</script>

<template>
    <div v-if="allPending" data-image-generation-stack class="grid w-80 max-w-full pr-3 pb-3">
        <!--
            Every card stacks in the same cell and carries its own loading animation,
            so the count stays readable and no card borrows another card's animation.
            They stay where the finished grid will be instead of centring on the message.
        -->
        <div
            v-for="card in stackCards"
            :key="card.key"
            :data-image-generation-stack-layer="card.index"
            :aria-hidden="card.index > 0 || undefined"
            class="col-start-1 row-start-1 overflow-hidden rounded-panel border border-border-subtle bg-card-sunken"
            :class="card.index === 0 ? 'relative z-10' : ''"
            :style="
                card.index === 0
                    ? undefined
                    : {
                          transform: `translate(${card.offset}px, ${card.offset}px) rotate(${card.rotation}deg)`,
                      }
            "
        >
            <ImageGeneration
                :status="pendingStatus"
                :status-text="pendingText"
                :show-status="false"
                :interactive="false"
                size="fluid"
                :label="pendingText"
                :retryable="card.index === 0"
                @retry="emit('retryImage')"
            />
        </div>
        <p
            role="status"
            aria-live="polite"
            class="col-start-1 row-start-2 mt-7 text-center font-serif text-caption text-message-muted"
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
