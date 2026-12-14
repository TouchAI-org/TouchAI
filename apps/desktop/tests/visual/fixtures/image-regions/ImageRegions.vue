<script setup lang="ts">
    import { computed, provide, ref } from 'vue';

    import {
        type ModelAssetReference,
        type ModelOperationsApi,
        modelOperationsKey,
    } from '@/app/api/models/operations';
    import GeneratedImage from '@/views/SearchView/components/GeneratedImage.vue';
    import {
        imageComposerKey,
        type ImageReferenceRegion,
    } from '@/views/SearchView/composables/imageComposer';

    /*
     * Region editing lives on the enlarged preview now, so the fixture renders the
     * real generated image: its edit action opens the preview in editing mode and the
     * applied region lands in the composer stub below.
     */
    const original = document.createElement('canvas');
    original.width = 256;
    original.height = 192;
    const context = original.getContext('2d')!;
    context.fillStyle = '#e0cdb1';
    context.fillRect(0, 0, 256, 192);
    context.fillStyle = '#4b7182';
    context.fillRect(96, 64, 64, 64);
    const source = original.toDataURL('image/png');
    const asset: ModelAssetReference = {
        key: 'fixture',
        name: 'reference.png',
        size: 0,
        mediaType: 'image/png',
    };
    const output = ref('');
    async function unavailable(): Promise<never> {
        throw new Error('This fixture only previews local image regions.');
    }
    provide(modelOperationsKey, {
        decision: unavailable,
        embedding: unavailable,
        rerank: unavailable,
        image: unavailable,
        preview: async () => source,
        saveOriginal: unavailable,
        copyOriginal: async () => {},
    } satisfies ModelOperationsApi);
    async function inspect(bytes: Uint8Array) {
        const image = await createImageBitmap(
            new Blob([new Uint8Array(bytes)], { type: 'image/png' })
        );
        const raster = document.createElement('canvas');
        raster.width = image.width;
        raster.height = image.height;
        const target = raster.getContext('2d')!;
        target.drawImage(image, 0, 0);
        image.close();
        const pixel = (x: number, y: number) => [...target.getImageData(x, y, 1, 1).data];
        const rgba = target.getImageData(0, 0, raster.width, raster.height).data;
        let nonOpaquePixels = 0;
        for (let index = 3; index < rgba.length; index += 4) {
            if (rgba[index] !== 255) nonOpaquePixels++;
        }
        return {
            width: raster.width,
            height: raster.height,
            corner: pixel(0, 0),
            center: pixel(128, 96),
            right: pixel(255, 96),
            nonOpaquePixels,
        };
    }
    provide(imageComposerKey, {
        controls: computed(() => ({
            edit: true,
            mask: true,
            quality: true,
            size: true,
            sizes: undefined,
            customSizes: false,
            maxCount: 4,
        })),
        async reference(_, region?: ImageReferenceRegion) {
            if (region?.mask)
                output.value = JSON.stringify({
                    mask: await inspect(region.mask),
                    ...(region.base ? { base: await inspect(region.base) } : {}),
                });
        },
    });
</script>

<template>
    <div class="p-4">
        <div class="w-4/5">
            <GeneratedImage :asset="asset" :gallery="[asset]" :gallery-index="0" />
        </div>
        <output data-testid="edit-pixels">{{ output }}</output>
    </div>
</template>
