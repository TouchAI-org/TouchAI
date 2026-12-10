<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({ name: 'UiTableBody' });

    import type { HTMLAttributes } from 'vue';

    import { cn } from '@/lib/utils';

    const props = withDefaults(defineProps<{ class?: HTMLAttributes['class'] }>(), {
        class: '',
    });
</script>

<template>
    <tbody data-slot="table-body" :class="cn('divide-hairline', props.class)">
        <slot />
    </tbody>
</template>
