<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({ name: 'UiTableCell' });

    import type { HTMLAttributes } from 'vue';

    import { cn } from '@/lib/utils';

    const props = withDefaults(
        defineProps<{
            align?: 'left' | 'right' | 'center';
            numeric?: boolean;
            class?: HTMLAttributes['class'];
        }>(),
        {
            align: 'left',
            numeric: false,
            class: '',
        }
    );
</script>

<template>
    <td
        data-slot="table-cell"
        :class="
            cn(
                'px-3 py-2.5 text-compact text-text-primary',
                align === 'right' && 'text-right',
                align === 'center' && 'text-center',
                numeric && 'tabular-nums',
                props.class
            )
        "
    >
        <slot />
    </td>
</template>
