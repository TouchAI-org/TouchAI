<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({ name: 'UiTableHead' });

    import type { HTMLAttributes } from 'vue';

    import { cn } from '@/lib/utils';

    const props = withDefaults(
        defineProps<{
            align?: 'left' | 'right' | 'center';
            class?: HTMLAttributes['class'];
        }>(),
        {
            align: 'left',
            class: '',
        }
    );
</script>

<template>
    <th
        data-slot="table-head"
        :class="
            cn(
                'px-3 py-2 text-caption font-medium whitespace-nowrap text-text-tertiary',
                align === 'right' && 'text-right',
                align === 'center' && 'text-center',
                props.class
            )
        "
    >
        <slot />
    </th>
</template>
