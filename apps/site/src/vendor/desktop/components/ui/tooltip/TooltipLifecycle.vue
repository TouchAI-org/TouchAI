<!-- Vendored verbatim from TouchAI pr-920 (e62eb2b9): apps/desktop/src/components/ui/tooltip/TooltipLifecycle.vue -->
<script setup lang="ts">
    import { injectTooltipRootContext } from 'reka-ui';
    import { watch } from 'vue';

    import { useTooltipLifecycle } from './lifecycle';

    const props = defineProps<{ whenTruncated?: true | string }>();
    const root = injectTooltipRootContext();

    function dismiss() {
        // Also cancels Reka's pending opening timer, before any content exists.
        root.onClose();
    }

    useTooltipLifecycle(root.trigger, root.open, dismiss);
    // Read the current layout only when Reka would open the hint.
    watch(
        () => props.whenTruncated && root.open.value,
        (checkOverflow) => {
            if (!checkOverflow || !props.whenTruncated) return;
            const trigger = root.trigger.value;
            const label =
                props.whenTruncated === true
                    ? trigger
                    : trigger?.querySelector(props.whenTruncated);
            if (
                !label ||
                (label.scrollWidth <= label.clientWidth && label.scrollHeight <= label.clientHeight)
            ) {
                dismiss();
            }
        },
        { flush: 'sync' }
    );
    watch(root.disabled, (disabled) => {
        if (disabled) dismiss();
    });
</script>

<template><slot /></template>
