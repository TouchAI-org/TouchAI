<script setup lang="ts">
    import { ImageNode, type ImageNodeProps } from 'markstream-vue';
    import { computed, nextTick, ref, watch } from 'vue';

    import { Button } from '@/components/ui/button';
    import { useImagePreview } from '@/components/ui/image-preview/useImagePreview';
    import { t } from '@/i18n';

    defineOptions({ inheritAttrs: false });
    const props = defineProps<ImageNodeProps>();
    const approvedSource = ref('');
    const loaded = ref(false);
    const root = ref<HTMLElement | null>(null);
    const preview = useImagePreview();
    // This boundary also covers reopened history whose review annotations are gone.
    const localSource = computed(() =>
        /^(?:data:image\/(?:png|jpeg|gif|webp);|blob:|asset:)/i.test(props.node.src)
    );
    const canRender = computed(() => localSource.value || approvedSource.value === props.node.src);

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
        v-if="canRender"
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
    <Button v-else variant="outline-neutral" :title="node.src" @click="approvedSource = node.src">
        {{ t('conversation.image.loadRemote') }}
        <span v-if="node.alt">({{ node.alt }})</span>
    </Button>
</template>
