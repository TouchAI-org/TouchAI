<script setup lang="ts">
    import { type ObjectDirective, ref } from 'vue';

    import { notify } from '@/app/api/windows/notifications';
    import {
        type PreviewImage,
        useImagePreview,
    } from '@/components/ui/image-preview/useImagePreview';
    import { t } from '@/i18n';

    const props = defineProps<{
        src: string;
        name: string;
        ready: boolean;
        gallery?: () => Promise<PreviewImage[]>;
        galleryIndex: number;
    }>();
    defineEmits<{ load: [event: Event]; error: [] }>();
    const image = ref<HTMLImageElement | null>(null);
    const preview = useImagePreview();
    const vReleaseSource: ObjectDirective<HTMLImageElement> = {
        beforeUnmount(element) {
            element.removeAttribute('src');
        },
    };
    async function open(event: MouseEvent) {
        const trigger = event.currentTarget as HTMLElement;
        const index = props.galleryIndex;
        try {
            const images: PreviewImage[] = props.gallery
                ? await props.gallery()
                : [{ src: props.src, name: props.name }];
            if (!trigger.isConnected || index !== props.galleryIndex || !images[index]) return;
            images[index].element = image.value ?? undefined;
            await preview.open(images, index, trigger);
        } catch {
            notify({ title: 'TouchAI', body: t('imagePreview.loadError') });
        }
    }
</script>

<template>
    <button
        type="button"
        :disabled="!ready"
        :aria-label="t('imagePreview.open', { name })"
        aria-haspopup="dialog"
        data-focus-managed
        class="block size-full cursor-zoom-in outline-none"
        @click.stop="open"
    >
        <img
            ref="image"
            v-release-source
            :src="src"
            :alt="name"
            decoding="async"
            class="size-full object-cover"
            @load="$emit('load', $event)"
            @error="$emit('error')"
        />
    </button>
</template>

<style scoped>
    button:focus-visible {
        filter: brightness(var(--brightness-focus-image));
    }
</style>
