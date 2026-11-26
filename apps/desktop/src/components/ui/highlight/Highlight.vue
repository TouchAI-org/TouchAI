<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiHighlight',
    });

    import { cva, type VariantProps } from 'class-variance-authority';
    import { Primitive, type PrimitiveProps } from 'reka-ui';
    import type { HTMLAttributes } from 'vue';
    import { computed } from 'vue';

    import { cn } from '@/lib/utils';

    /*
     * The one highlight treatment.
     *
     * The session history matched the query with a primary-tinted box that drew
     * its own inset ring, while markdown `<mark>` used Tailwind's cold
     * `yellow-200`. Two "this matched" colours in the same window. This
     * component is the `<mark>` case and the search case at once, so they cannot
     * drift apart again.
     *
     * `box-decoration-clone` keeps a wrapped match from painting one tall box
     * across both lines, which the history copy already relied on.
     */
    const highlightVariants = cva(
        'rounded-xs box-decoration-clone bg-highlight px-1 py-px font-semibold text-highlight-foreground',
        {
            variants: {
                tone: {
                    default: '',
                    /** Both contexts use fill-only emphasis. */
                    quiet: '',
                },
            },
            defaultVariants: {
                tone: 'default',
            },
        }
    );

    type HighlightVariants = VariantProps<typeof highlightVariants>;

    interface Props extends PrimitiveProps {
        tone?: NonNullable<HighlightVariants['tone']>;
        class?: HTMLAttributes['class'];
    }

    const props = withDefaults(defineProps<Props>(), {
        as: 'mark',
        tone: 'default',
        class: '',
    });

    const delegatedProps = computed(() => {
        const delegated = { ...props } as Record<string, unknown>;
        delete delegated.class;
        delete delegated.tone;
        return delegated;
    });

    const resolvedClass = computed(() => cn(highlightVariants({ tone: props.tone }), props.class));
</script>

<template>
    <Primitive v-bind="delegatedProps" data-slot="highlight" :class="resolvedClass">
        <slot />
    </Primitive>
</template>
