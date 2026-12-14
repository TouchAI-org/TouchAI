<script setup lang="ts">
    import { computed, ref } from 'vue';

    import type { RegionStroke } from '@/components/ui/image-generation/regionStrokes';
    import { useImagePreview } from '@/components/ui/image-preview/useImagePreview';

    import AttachmentCard from './AttachmentCard.vue';

    const props = defineProps<{
        items: {
            id: string;
            name: string;
            preview?: string;
            size?: number;
            mimeType?: string;
            regionStrokes?: RegionStroke[];
        }[];
    }>();
    const list = ref<HTMLElement | null>(null);
    const preview = useImagePreview();
    const layout = computed(() =>
        props.items.length === 1 ? 'single' : props.items.length === 3 ? 'trio' : 'grid'
    );

    function showImage(index: number, event: MouseEvent) {
        const thumbnails = Array.from(list.value?.children ?? []);
        const images = props.items.map((item, imageIndex) => ({
            src: item.preview ?? '',
            name: item.name,
            fileName: item.name,
            ...(item.size !== undefined ? { fileSize: item.size } : {}),
            ...(item.mimeType ? { mediaType: item.mimeType } : {}),
            element: thumbnails[imageIndex]?.querySelector('img') ?? undefined,
            ...(item.regionStrokes?.length ? { initialStrokes: item.regionStrokes } : {}),
        }));
        void preview.open(images, index, event.currentTarget as HTMLElement);
    }
</script>

<template>
    <ul
        ref="list"
        role="list"
        class="relative grid max-w-full self-end overflow-hidden rounded-panel"
        data-attachment-kind="images"
        :data-layout="layout"
        :data-pair="items.length === 2 || undefined"
        data-local-keyboard
    >
        <li v-for="(item, index) in items" :key="item.id" :data-attachment-id="item.id">
            <AttachmentCard
                :thumbnail="layout === 'single' ? 'single' : 'tile'"
                :name="item.name"
                :preview="item.preview"
                :region-strokes="item.regionStrokes"
                @preview="showImage(index, $event)"
            />
        </li>
    </ul>
</template>

<style scoped>
    [data-attachment-kind='images'] {
        width: calc(var(--spacing) * 80);
        grid-template-columns: repeat(2, minmax(0, 1fr));
        grid-auto-rows: calc(var(--spacing) * 24);
        gap: var(--stroke-css-pixel);
        background: var(--color-hairline);
    }
    [data-attachment-kind='images']::after {
        position: absolute;
        inset: 0;
        border-radius: inherit;
        box-shadow: inset 0 0 0 var(--stroke-css-pixel) var(--color-hairline);
        content: '';
        pointer-events: none;
    }
    [data-attachment-kind='images'] > li {
        min-width: 0;
        min-height: 0;
        overflow: hidden;
        background: var(--color-background);
    }
    [data-layout='single'] {
        width: fit-content;
        grid-template-columns: minmax(0, 1fr);
        grid-auto-rows: auto;
    }
    [data-pair] {
        grid-auto-rows: calc(var(--spacing) * 48);
    }
    [data-layout='trio'] {
        grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
    }
    [data-layout='trio'] > li:first-child {
        grid-row: span 2;
    }
    [data-layout='grid'] > li:last-child:nth-child(odd) {
        grid-column: span 2;
    }
</style>
