<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import { IconTile } from '@components/ui/icon-tile';

    import ListRow from './ListRow.vue';

    defineProps<{ label: string }>();
</script>

<template>
    <ListRow
        type="button"
        class="cursor-pointer items-center gap-2.5 rounded-card border border-transparent px-3 py-2.5"
    >
        <IconTile icon="plus" size="sm" tone="muted" class="bg-surface-hover" />
        <span
            class="min-w-0 flex-1 text-compact font-normal break-words whitespace-normal text-text-heading"
        >
            {{ label }}
        </span>
    </ListRow>
</template>
