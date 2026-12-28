<script setup lang="ts">
    import { ImageNode, type ImageNodeProps } from 'markstream-vue';
    import { computed, nextTick, ref, watch } from 'vue';

    import { useImagePreview } from '@/components/ui/image-preview/useImagePreview';
    import { t } from '@/i18n';
    import { usePrivacyStore } from '@/stores/privacy';

    defineOptions({ inheritAttrs: false });
    const props = defineProps<ImageNodeProps>();
    const loaded = ref(false);
    const root = ref<HTMLElement | null>(null);
    const preview = useImagePreview();
    const privacy = usePrivacyStore();

    function isRemoteImageSource(source: string): boolean {
        try {
            const base = new URL(document.baseURI);
            const resolved = new URL(source.trim(), base);
            return (
                !['asset:', 'blob:', 'data:', 'tauri:'].includes(resolved.protocol) &&
                resolved.origin !== base.origin
            );
        } catch {
            return true;
        }
    }

    const suppressRemoteImage = computed(
        () => privacy.privacyFilterSettings.enabled && isRemoteImageSource(props.node.src)
    );

    watch(
        () => props.node.src,
        () => {
            loaded.value = false;
        }
    );

    async function onLoad() {
        loaded.value = true;
        await nextTick();
        const image = root.value?.querySelector('img');
        if (image) image.tabIndex = -1;
    }

    function open() {
        const trigger = root.value;
        const image = trigger?.querySelector('img');
        if (!trigger || !image?.currentSrc || !image.naturalWidth) return;
        const container = trigger.closest('.touchai-markdown') ?? trigger;
        const images = Array.from(
            container.querySelectorAll<HTMLImageElement>('[data-markdown-image] img')
        ).filter((element) => element.currentSrc);
        void preview.open(
            images.map((element) => ({ src: element.currentSrc, name: element.alt, element })),
            images.indexOf(image),
            trigger
        );
    }
</script>

<template>
    <span
        v-if="suppressRemoteImage"
        class="inline-block max-w-full rounded-card"
        data-markdown-image
        role="img"
        :aria-label="node.alt || undefined"
    >
        {{ node.alt }}
    </span>
    <span
        v-else
        ref="root"
        :role="loaded ? 'button' : undefined"
        :tabindex="loaded ? 0 : undefined"
        :aria-haspopup="loaded ? 'dialog' : undefined"
        :aria-label="
            t('imagePreview.open', {
                name: node.alt || t('conversation.attachment.unnamedImage'),
            })
        "
        class="inline-block max-w-full cursor-zoom-in rounded-card"
        data-markdown-image
        data-local-keyboard
        @click.stop.prevent="open"
        @keydown.enter.stop.prevent="open"
        @keydown.space.stop.prevent="open"
    >
        <ImageNode v-bind="props" @load="onLoad" @error="loaded = false" />
    </span>
</template>
