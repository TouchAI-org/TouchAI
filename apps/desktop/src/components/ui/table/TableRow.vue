<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({ name: 'UiTableRow' });

    import type { HTMLAttributes } from 'vue';

    import { cn } from '@/lib/utils';

    const props = withDefaults(defineProps<{ class?: HTMLAttributes['class'] }>(), {
        class: '',
    });
</script>

<template>
    <tr
        data-slot="table-row"
        :class="cn('transition-colors hover:bg-surface-hover-soft', props.class)"
    >
        <slot />
    </tr>
</template>
