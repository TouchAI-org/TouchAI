<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({ name: 'UiTableHeader' });

    import type { HTMLAttributes } from 'vue';

    import { cn } from '@/lib/utils';

    const props = withDefaults(defineProps<{ class?: HTMLAttributes['class'] }>(), {
        class: '',
    });
</script>

<template>
    <thead data-slot="table-header" :class="cn('hairline-b', props.class)">
        <slot />
    </thead>
</template>
