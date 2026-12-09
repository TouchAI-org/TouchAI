<script setup lang="ts">
    import { AlertDialogAction, type AlertDialogActionProps, useForwardProps } from 'reka-ui';
    import type { HTMLAttributes } from 'vue';
    import { computed } from 'vue';

    import { cn } from '@/lib/utils';

    interface Props extends AlertDialogActionProps {
        class?: HTMLAttributes['class'];
        variant?: 'default' | 'danger';
    }

    const props = defineProps<Props>();

    const delegatedProps = computed(() => {
        const delegated = { ...props };
        delete delegated.class;
        delete delegated.variant;
        return delegated;
    });

    const forwarded = useForwardProps(delegatedProps);
</script>

<template>
    <AlertDialogAction
        v-bind="forwarded"
        :class="
            cn(
                props.asChild
                    ? ''
                    : 't-press flex-1 rounded-control px-4 py-2 font-serif text-sm font-medium text-control-foreground underline-offset-4 focus-visible:underline',
                props.variant === 'danger'
                    ? 'bg-control-danger hover:bg-control-danger-hover focus-visible:bg-control-danger-hover'
                    : 'bg-control hover:bg-control-hover focus-visible:bg-control-hover',
                props.class
            )
        "
    >
        <slot />
    </AlertDialogAction>
</template>
