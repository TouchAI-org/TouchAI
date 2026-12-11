<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<template>
    <button
        class="t-press flex h-7 w-7 items-center justify-center"
        :class="
            appearance === 'overlay'
                ? 'cursor-pointer rounded-full text-text-inverse hover:bg-text-inverse/15 hover:text-text-inverse'
                : 'rounded-control text-message-action hover:bg-message-action-surface hover:text-message-action-hover'
        "
        :aria-label="ariaLabel"
        @click.stop="handler"
    >
        <AppIcon :name="icon" class="h-3.5 w-3.5" />
    </button>
</template>

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import type { AppIconName } from '@components/appIconMap';

    interface Props {
        icon: AppIconName;
        handler: () => void;
        ariaLabel?: string;
        appearance?: 'default' | 'overlay';
    }

    withDefaults(defineProps<Props>(), {
        ariaLabel: '',
        appearance: 'default',
    });
</script>
