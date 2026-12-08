<!-- Vendored verbatim from TouchAI pr-920 (e62eb2b9): apps/desktop/src/components/ui/tooltip/TooltipTriggerElement.vue -->
<script setup lang="ts">
    import { Slot, useForwardExpose } from 'reka-ui';

    defineOptions({ inheritAttrs: false });
    defineProps<{ dataState?: string }>();
    const { forwardRef } = useForwardExpose();
</script>

<template>
    <!-- A tooltip must not replace the checked/open state of its child control. -->
    <Slot :ref="forwardRef" v-bind="$attrs" :data-tooltip-state="dataState || undefined">
        <slot />
    </Slot>
</template>
