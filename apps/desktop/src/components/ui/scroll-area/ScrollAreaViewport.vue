<script setup lang="ts">
    import { useScrollFade } from '@composables/useScrollFade';
    import { ScrollAreaViewport, type ScrollAreaViewportProps } from 'reka-ui';
    import { computed, ref } from 'vue';

    defineOptions({ inheritAttrs: false });
    const props = defineProps<ScrollAreaViewportProps>();
    const viewportRef = ref<InstanceType<typeof ScrollAreaViewport> | null>(null);
    const viewportElement = computed(() => viewportRef.value?.viewportElement ?? null);
    const { scrollFadeStyle } = useScrollFade(viewportElement);

    defineExpose({ viewportElement });
</script>

<template>
    <ScrollAreaViewport
        ref="viewportRef"
        v-bind="{ ...props, ...$attrs }"
        data-scroll-fade
        :style="scrollFadeStyle"
    >
        <slot />
    </ScrollAreaViewport>
</template>
