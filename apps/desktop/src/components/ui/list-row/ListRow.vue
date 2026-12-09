<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiListRow',
    });

    import { cva, type VariantProps } from 'class-variance-authority';
    import { Primitive, type PrimitiveProps } from 'reka-ui';
    import type { HTMLAttributes } from 'vue';
    import { computed } from 'vue';

    import { cn } from '@/lib/utils';

    /*
     * The interactive row shared by the session history and the model picker.
     *
     * Both lists had their own copy of the same three states, with different
     * borders and a different tint for "the keyboard is here" versus "this is
     * the open session". One component means one answer to each state, and the
     * answers are fills: no row draws a box around itself.
     */
    const listRowVariants = cva(
        'flex w-full min-w-0 items-start gap-2 rounded-control px-3 py-2 text-left font-serif transition-colors focus-visible:bg-row-selected focus-visible:underline underline-offset-4',
        {
            variants: {
                state: {
                    default: 'hover:bg-row-hover',
                    active: 'bg-row-active',
                    selected: 'bg-row-selected',
                },
                disabled: {
                    true: 'pointer-events-none opacity-50',
                    false: '',
                },
            },
            defaultVariants: {
                state: 'default',
                disabled: false,
            },
        }
    );

    type ListRowVariants = VariantProps<typeof listRowVariants>;

    interface Props extends PrimitiveProps {
        state?: NonNullable<ListRowVariants['state']>;
        disabled?: boolean;
        class?: HTMLAttributes['class'];
    }

    const props = withDefaults(defineProps<Props>(), {
        as: 'button',
        state: 'default',
        disabled: false,
        class: '',
    });

    const delegatedProps = computed(() => {
        const delegated = { ...props } as Record<string, unknown>;
        delete delegated.class;
        delete delegated.state;
        delete delegated.disabled;
        return delegated;
    });

    const resolvedClass = computed(() =>
        cn(listRowVariants({ state: props.state, disabled: props.disabled }), props.class)
    );
</script>

<template>
    <Primitive
        v-bind="delegatedProps"
        data-slot="list-row"
        data-focus-managed
        :data-state="props.state"
        :class="resolvedClass"
    >
        <slot />
    </Primitive>
</template>
