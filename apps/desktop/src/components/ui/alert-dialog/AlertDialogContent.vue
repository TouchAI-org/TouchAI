<script setup lang="ts">
    import {
        AlertDialogContent,
        type AlertDialogContentEmits,
        type AlertDialogContentProps,
        AlertDialogOverlay,
        AlertDialogPortal,
        useForwardPropsEmits,
    } from 'reka-ui';
    import type { HTMLAttributes } from 'vue';
    import { computed, mergeProps, useAttrs } from 'vue';

    import { cn } from '@/lib/utils';

    import { useSettingsModalTarget } from '../settingsModalTarget';

    defineOptions({ inheritAttrs: false });

    interface Props extends AlertDialogContentProps {
        class?: HTMLAttributes['class'];
        overlayClass?: HTMLAttributes['class'];
    }

    const attrs = useAttrs();

    const props = defineProps<Props>();
    const emits = defineEmits<AlertDialogContentEmits>();

    const delegatedProps = computed(() => {
        const delegated = { ...props };
        delete delegated.class;
        delete delegated.overlayClass;
        return delegated;
    });

    const forwarded = useForwardPropsEmits(delegatedProps, emits);
    const forwardedWithAttrs = computed(() => mergeProps(forwarded.value, attrs));
    const { portalTarget, inSettingsShell } = useSettingsModalTarget();
</script>

<template>
    <AlertDialogPortal :to="portalTarget">
        <AlertDialogOverlay
            :class="
                cn(
                    inSettingsShell ? 'absolute' : 'fixed',
                    'pointer-events-auto inset-0 z-modal bg-overlay backdrop-blur-sm',
                    't-overlay',
                    props.overlayClass
                )
            "
        />
        <AlertDialogContent
            v-bind="forwardedWithAttrs"
            :class="
                cn(
                    /*
                     * `overflow-y-auto` pairs with the `max-h` cap: without it the box
                     * stops growing while its content keeps `overflow: visible`, so the
                     * overflow runs past the viewport and footer actions become
                     * unreachable. `ConfirmDialog` puts its slot here directly, so the
                     * scroll container has to live at this level.
                     */
                    inSettingsShell ? 'absolute' : 'fixed',
                    'pointer-events-auto inset-x-0 top-1/2 z-modal mx-auto grid max-h-[calc(100dvh-4rem)] w-full max-w-md -translate-y-1/2 overflow-y-auto',
                    'hairline rounded-panel bg-popover p-6 text-popover-foreground shadow-popover',
                    't-modal',
                    props.class
                )
            "
        >
            <slot />
        </AlertDialogContent>
    </AlertDialogPortal>
</template>
