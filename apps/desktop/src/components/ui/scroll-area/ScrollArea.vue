<script setup lang="ts">
    import {
        ScrollAreaRoot,
        type ScrollAreaRootProps,
        ScrollAreaScrollbar,
        ScrollAreaThumb,
    } from 'reka-ui';

    const props = defineProps<ScrollAreaRootProps>();
</script>

<template>
    <ScrollAreaRoot v-bind="props" class="relative">
        <slot />
        <ScrollAreaScrollbar orientation="vertical" class="z-10 flex w-1 touch-none select-none">
            <ScrollAreaThumb
                data-slot="scroll-area-thumb"
                class="relative flex-1 rounded-control bg-scrollbar-thumb hover:bg-scrollbar-thumb-hover"
            />
        </ScrollAreaScrollbar>
    </ScrollAreaRoot>
</template>
