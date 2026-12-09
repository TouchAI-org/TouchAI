<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiCard',
    });

    import { cva, type VariantProps } from 'class-variance-authority';
    import { Primitive, type PrimitiveProps } from 'reka-ui';
    import type { HTMLAttributes } from 'vue';
    import { computed } from 'vue';

    import { cn } from '@/lib/utils';

    const cardVariants = cva('min-w-0 text-card-foreground', {
        variants: {
            variant: {
                raised: 'hairline bg-card shadow-card',
                sunken: 'bg-card-sunken text-card-sunken-foreground',
                ghost: 'bg-transparent',
                overlay: 'bg-popover text-popover-foreground shadow-popover',
                attachment: 'hairline bg-message-attachment shadow-attachment',
            },
            padding: {
                none: '',
                tight: 'p-2',
                normal: 'p-3',
                roomy: 'p-4',
            },
            radius: {
                control: 'rounded-control',
                card: 'rounded-card',
                panel: 'rounded-panel',
            },
            interactive: {
                true: 'transition-colors hover:bg-card-hover hover:shadow-card-hover',
                false: '',
            },
        },
        defaultVariants: {
            variant: 'raised',
            padding: 'normal',
            radius: 'card',
            interactive: false,
        },
    });

    type CardVariants = VariantProps<typeof cardVariants>;
    type CardVariant = NonNullable<CardVariants['variant']>;
    type CardPadding = NonNullable<CardVariants['padding']>;
    type CardRadius = NonNullable<CardVariants['radius']>;

    interface Props extends PrimitiveProps {
        variant?: CardVariant;
        padding?: CardPadding;
        radius?: CardRadius;
        /** Adds the shared hover feedback for a card that is itself a control. */
        interactive?: boolean;
        class?: HTMLAttributes['class'];
    }

    const props = withDefaults(defineProps<Props>(), {
        as: 'div',
        variant: 'raised',
        padding: 'normal',
        radius: 'card',
        interactive: false,
        class: '',
    });

    const delegatedProps = computed(() => {
        const delegated = { ...props } as Record<string, unknown>;
        delete delegated.class;
        delete delegated.variant;
        delete delegated.padding;
        delete delegated.radius;
        delete delegated.interactive;
        return delegated;
    });

    const resolvedClass = computed(() =>
        cn(
            cardVariants({
                variant: props.variant,
                padding: props.padding,
                radius: props.radius,
                interactive: props.interactive,
            }),
            props.class
        )
    );
</script>

<template>
    <Primitive v-bind="delegatedProps" data-slot="card" :class="resolvedClass">
        <slot />
    </Primitive>
</template>
