<script setup lang="ts">
    import { computed, inject, onScopeDispose, ref, watch } from 'vue';

    import { type ModelAssetReference, useModelOperations } from '@/app/api/models/operations';
    import type { ImageLoadingPattern } from '@/components/ui/image-generation/effects';
    import GeneratedMedia from '@/components/ui/image-generation/GeneratedMedia.vue';
    import ImageGeneration from '@/components/ui/image-generation/ImageGeneration.vue';
    import {
        type PreviewImage,
        useImagePreview,
    } from '@/components/ui/image-preview/useImagePreview';
    import { t } from '@/i18n';

    import { generatedImageActions } from '../composables/generatedImageActions';
    import { imageComposerKey } from '../composables/imageComposer';
    import ImageActions from './ImageActions.vue';

    const props = withDefaults(
        defineProps<{
            asset?: ModelAssetReference;
            gallery?: ModelAssetReference[];
            galleryIndex?: number;
            status?: 'queued' | 'generating' | 'error';
            statusText?: string;
            effectPattern?: ImageLoadingPattern;
            live?: boolean;
            /** A grid cell stretches to its column; a lone image keeps its compact width. */
            inGrid?: boolean;
        }>(),
        { galleryIndex: 0, live: false, inGrid: false, effectPattern: undefined }
    );
    const emit = defineEmits<{ retry: [] }>();
    const operations = useModelOperations();
    const composer = inject(imageComposerKey, null);
    const imagePreview = useImagePreview();
    const figure = ref<HTMLElement | null>(null);
    const STREAM_ORIGINAL_MAX_BYTES = 6 * 1024 * 1024;

    /** Editing happens on the enlarged preview, so ask the preview to open in that mode. */
    async function openPreviewInEditor() {
        if (!props.asset || !(composer?.controls.value?.mask || composer?.controls.value?.edit))
            return;
        const index = props.galleryIndex;
        const trigger = findThumbnail(index);
        if (!trigger) return;
        const images = await previewImages();
        if (!images[index]) return;
        await imagePreview.open(images, index, trigger, { edit: true });
    }

    function findThumbnail(index: number) {
        const origin = figure.value;
        const thumbnail =
            index === props.galleryIndex
                ? origin
                : origin
                      ?.closest('[data-message-id]')
                      ?.querySelector(`[data-generated-image-index="${index}"]`);
        return (
            thumbnail?.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]:enabled') ??
            undefined
        );
    }

    async function previewImages(): Promise<PreviewImage[]> {
        if (!props.asset) return [];
        const assets = props.gallery?.length ? props.gallery : [props.asset];
        return Promise.all(
            assets.map(async (asset, index) => {
                const thumbnail = findThumbnail(index);
                const image = thumbnail?.querySelector<HTMLImageElement>('img');
                const resolution =
                    image?.naturalWidth && image.naturalHeight
                        ? `${image.naturalWidth} × ${image.naturalHeight}`
                        : undefined;
                return {
                    src: await operations.preview(asset, 'original'),
                    name: t('imageGeneration.original'),
                    fileName: asset.name,
                    fileSize: asset.size,
                    mediaType: asset.mediaType,
                    element: image ?? undefined,
                    actions: {
                        ...generatedImageActions(operations, asset),
                        ...(composer?.controls.value?.edit
                            ? {
                                  reference: () => {
                                      if (figure.value && composer.controls.value?.edit)
                                          composer.reference(asset);
                                  },
                              }
                            : {}),
                        ...(composer?.controls.value?.mask || composer?.controls.value?.edit
                            ? {
                                  edit: (region, instruction) =>
                                      composer.reference(asset, region, instruction),
                              }
                            : {}),
                    },
                    focusTarget: () => findThumbnail(index),
                    ...(resolution ? { resolution } : {}),
                };
            })
        );
    }
    const src = ref('');
    const missing = ref(false);
    const attempt = ref(0);
    const loaded = ref(false);
    const animateArrival = ref(false);
    const resolution = ref('');
    let sourceVariant: 'original' | 'bounded' = 'bounded';
    let upgradeStarted = false;
    let fallbackSrc = '';
    const mediaLoading = computed(
        () => Boolean(props.asset) && animateArrival.value && !loaded.value && !missing.value
    );
    const state = computed(() =>
        missing.value
            ? 'error'
            : props.asset
              ? mediaLoading.value && animateArrival.value
                  ? 'refining'
                  : 'complete'
              : (props.status ?? 'queued')
    );
    const statusText = computed(() =>
        missing.value
            ? t('imageGeneration.unavailable')
            : props.asset && !loaded.value
              ? t('common.loading')
              : !props.asset
                ? props.statusText
                : undefined
    );
    const label = computed(() =>
        props.asset
            ? t('imageGeneration.original')
            : (props.statusText ??
              t(`imageGeneration.${props.status ?? 'generating'}` as 'imageGeneration.generating'))
    );
    let current = 0;
    async function load(event: Event) {
        const revision = current;
        const image = event.target as HTMLImageElement;
        if (typeof image.decode === 'function') {
            try {
                await image.decode();
            } catch {
                if (revision === current) fail();
                return;
            }
        }
        if (revision !== current) return;
        loaded.value = true;
        if (!resolution.value && image.naturalWidth && image.naturalHeight)
            resolution.value = `${image.naturalWidth} × ${image.naturalHeight}`;
        if (sourceVariant === 'original' && !animateArrival.value) void upgradePreview();
    }
    async function upgradePreview() {
        if (upgradeStarted || !props.asset) return;
        upgradeStarted = true;
        const revision = current;
        try {
            const url = await operations.preview(props.asset, 'bounded');
            if (revision !== current || missing.value || url === src.value) return;
            const preload = new Image();
            preload.src = url;
            if (typeof preload.decode === 'function') {
                try {
                    await preload.decode();
                } catch {
                    return;
                }
            }
            if (revision !== current || missing.value) return;
            fallbackSrc = src.value;
            sourceVariant = 'bounded';
            src.value = url;
        } catch {
            return;
        }
    }
    function fail() {
        if (fallbackSrc && src.value !== fallbackSrc) {
            src.value = fallbackSrc;
            fallbackSrc = '';
            sourceVariant = 'original';
            return;
        }
        missing.value = true;
    }
    function retry() {
        if (props.asset) attempt.value++;
        else emit('retry');
    }
    onScopeDispose(() => {
        current++;
    });
    watch(
        [() => props.asset?.key, () => props.asset?.name, attempt],
        async () => {
            const revision = ++current;
            src.value = '';
            loaded.value = false;
            animateArrival.value = Boolean(props.asset) && props.live;
            resolution.value = '';
            sourceVariant = 'bounded';
            upgradeStarted = false;
            fallbackSrc = '';
            missing.value = false;
            if (!props.asset) return;
            const variant = props.asset.size <= STREAM_ORIGINAL_MAX_BYTES ? 'original' : 'bounded';
            try {
                const url = await operations.preview(props.asset, variant);
                if (revision === current) {
                    sourceVariant = variant;
                    src.value = url;
                }
            } catch {
                if (revision !== current) return;
                try {
                    const url = await operations.preview(
                        props.asset,
                        variant === 'original' ? 'bounded' : 'original'
                    );
                    if (revision === current) {
                        sourceVariant = variant === 'original' ? 'bounded' : 'original';
                        src.value = url;
                    }
                } catch {
                    if (revision === current) missing.value = true;
                }
            }
        },
        { immediate: true }
    );
</script>

<template>
    <figure
        ref="figure"
        class="grid min-w-0 justify-items-start gap-2 font-serif"
        :class="inGrid ? 'w-full justify-items-stretch' : 'w-full max-w-52'"
        data-image-controls
        data-local-keyboard
        :data-image-grid-cell="inGrid || undefined"
        :data-generated-image-index="asset ? galleryIndex : undefined"
    >
        <ImageGeneration
            :status="state"
            :status-text="statusText"
            :show-status="false"
            :media-loading="mediaLoading"
            :label="label"
            :effect-pattern="effectPattern"
            :size="inGrid ? 'fluid' : 'compact'"
            retryable
            @retry="retry"
        >
            <GeneratedMedia
                v-if="src && asset && !missing"
                :key="`${asset.key}:${asset.name}:${attempt}`"
                :src="src"
                :name="t('imageGeneration.original')"
                :ready="loaded"
                :gallery="previewImages"
                :gallery-index="galleryIndex"
                @load="load"
                @error="fail"
            />
            <template v-if="asset" #overlay>
                <ImageActions :asset="asset" :resolution="resolution" @edit="openPreviewInEditor" />
            </template>
        </ImageGeneration>
    </figure>
</template>
