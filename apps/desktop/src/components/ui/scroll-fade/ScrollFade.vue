<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import { useScrollFade } from '@composables/useScrollFade';
    import type { HTMLAttributes } from 'vue';
    import { ref } from 'vue';

    import { cn } from '@/lib/utils';

    defineOptions({
        name: 'UiScrollFade',
        inheritAttrs: false,
    });

    /*
     * One scroll-fade contract for every list: the viewport carries `data-scroll-fade`
     * (the shared mask in `tailwind.css`) and the composable publishes
     * `--scroll-fade-top/bottom` from the real scroll position, so the edge only fades
     * while there is more content in that direction.
     *
     * Pass `as` to keep the host element a real `nav`/`ul`/`section`; components that
     * cannot own their scroll host (Reka scroll viewports, virtualised lists) still
     * call `useScrollFade` directly — same implementation, same class contract.
     */
    const props = withDefaults(
        defineProps<{
            as?: string;
            fadeSize?: number;
            class?: HTMLAttributes['class'];
        }>(),
        { as: 'div', fadeSize: 28, class: '' }
    );

    const viewport = ref<HTMLElement | null>(null);
    const { scrollFadeStyle } = useScrollFade(viewport, props.fadeSize);

    defineExpose({ viewport, scrollFadeStyle });
</script>

<template>
    <component
        :is="as"
        ref="viewport"
        v-bind="$attrs"
        data-scroll-fade
        :style="scrollFadeStyle"
        :class="cn('overflow-y-auto', props.class)"
    >
        <slot />
    </component>
</template>
