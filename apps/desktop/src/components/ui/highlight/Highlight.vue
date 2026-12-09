<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiHighlight',
    });

    import { Primitive, type PrimitiveProps } from 'reka-ui';
    import type { HTMLAttributes } from 'vue';

    import { cn } from '@/lib/utils';

    interface Props extends PrimitiveProps {
        class?: HTMLAttributes['class'];
    }

    const props = withDefaults(defineProps<Props>(), {
        as: 'mark',
        class: '',
    });
</script>

<template>
    <Primitive
        :as="as"
        :as-child="asChild"
        data-slot="highlight"
        :class="
            cn(
                'rounded-xs bg-highlight box-decoration-clone px-1 py-px font-semibold text-highlight-foreground',
                props.class
            )
        "
    >
        <slot />
    </Primitive>
</template>
