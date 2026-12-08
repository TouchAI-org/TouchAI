<!-- Vendored verbatim from TouchAI pr-920 (e62eb2b9): apps/desktop/src/components/ui/tooltip/TooltipTrigger.vue -->
<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiTooltipTrigger',
    });

    import {
        injectTooltipRootContext,
        TooltipTrigger as RekaTooltipTrigger,
        type TooltipTriggerProps,
        useForwardExpose,
        useForwardProps,
    } from 'reka-ui';
    import { computed } from 'vue';

    import TooltipTriggerElement from './TooltipTriggerElement.vue';

    type Props = TooltipTriggerProps;

    const props = defineProps<Props>();

    const delegatedProps = computed(() => ({ ...props }));

    const forwarded = useForwardProps(delegatedProps);
    const { forwardRef } = useForwardExpose();
    const root = injectTooltipRootContext();

    function handlePointerMove(event: PointerEvent) {
        if (event.buttons) root.onClose();
    }
</script>

<template>
    <RekaTooltipTrigger :ref="forwardRef" v-bind="forwarded" @pointermove="handlePointerMove">
        <TooltipTriggerElement v-if="asChild"><slot /></TooltipTriggerElement>
        <slot v-else />
    </RekaTooltipTrigger>
</template>
