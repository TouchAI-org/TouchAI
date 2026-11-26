<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<template>
    <Tooltip as-child :text="ariaLabel">
        <button
            class="t-press flex h-7 w-7 items-center justify-center rounded-md text-message-action hover:bg-message-action-surface hover:text-message-action-hover"
            :aria-label="ariaLabel"
            @click.stop="handler"
        >
            <AppIcon :name="icon" class="h-3.5 w-3.5" />
        </button>
    </Tooltip>
</template>

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import type { AppIconName } from '@components/appIconMap';
    import { Tooltip } from '@components/ui/tooltip';

    interface Props {
        icon: AppIconName;
        handler: () => void;
        ariaLabel?: string;
    }

    withDefaults(defineProps<Props>(), {
        ariaLabel: '',
    });
</script>
