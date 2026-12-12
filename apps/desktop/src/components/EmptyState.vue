<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->

<script setup lang="ts">
    import type { AppIconName } from '@components/appIconMap';
    import {
        EmptyState as UiEmptyState,
        type EmptyStateSize,
        type EmptyStateType,
    } from '@components/ui/empty-state';

    withDefaults(
        defineProps<{
            title: string;
            description?: string;
            icon?: AppIconName;
            size?: EmptyStateSize;
            type?: EmptyStateType;
        }>(),
        {
            description: undefined,
            icon: undefined,
            size: 'default',
            type: 'empty',
        }
    );
</script>

<template>
    <UiEmptyState :title="title" :description="description" :icon="icon" :size="size" :type="type">
        <template v-if="$slots.description" #description>
            <slot name="description" />
        </template>
        <template v-if="$slots.actions" #actions>
            <slot name="actions" />
        </template>
    </UiEmptyState>
</template>
