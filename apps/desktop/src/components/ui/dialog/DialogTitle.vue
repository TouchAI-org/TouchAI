<script setup lang="ts">
    import { cva, type VariantProps } from 'class-variance-authority';
    import { DialogTitle, type DialogTitleProps, useForwardProps } from 'reka-ui';
    import type { HTMLAttributes } from 'vue';
    import { computed } from 'vue';

    import { cn } from '@/lib/utils';

    const titleVariants = cva('font-serif text-base font-semibold', {
        variants: {
            tone: {
                default: 'text-message-foreground',
                strong: 'text-text-heading',
            },
        },
        defaultVariants: { tone: 'default' },
    });

    interface Props extends DialogTitleProps {
        class?: HTMLAttributes['class'];
        tone?: VariantProps<typeof titleVariants>['tone'];
    }

    const props = defineProps<Props>();

    const delegatedProps = computed(() => {
        const delegated = { ...props };
        delete delegated.class;
        delete delegated.tone;
        return delegated;
    });

    const forwarded = useForwardProps(delegatedProps);
</script>

<template>
    <DialogTitle v-bind="forwarded" :class="cn(titleVariants({ tone: props.tone }), props.class)">
        <slot />
    </DialogTitle>
</template>
