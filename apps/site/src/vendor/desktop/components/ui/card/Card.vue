<!-- Vendored verbatim from TouchAI pr-920 (e62eb2b9): apps/desktop/src/components/ui/card/Card.vue -->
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

    /*
     * The one content surface of the main window.
     *
     * Content uses the white fill and a hairline; overlays own elevation.
     * Nested blocks use the next step of the same warm neutral palette.
     */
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
                true: '',
                false: '',
            },
        },
        compoundVariants: [
            {
                interactive: true,
                class: 'transition-colors hover:bg-card-hover hover:shadow-card-hover',
            },
        ],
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
