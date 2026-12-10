<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({ name: 'UiTable' });

    import type { HTMLAttributes } from 'vue';

    import { cn } from '@/lib/utils';

    const props = withDefaults(defineProps<{ class?: HTMLAttributes['class'] }>(), {
        class: '',
    });
</script>

<template>
    <div class="w-full overflow-x-auto">
        <table
            data-slot="table"
            :class="
                cn('w-full border-collapse text-left text-compact text-text-primary', props.class)
            "
        >
            <slot />
        </table>
    </div>
</template>
