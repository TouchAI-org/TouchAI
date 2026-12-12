<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<template>
    <Button
        :variant="appearance === 'overlay' ? 'overlay' : 'ghost'"
        size="icon-sm"
        :class="
            appearance === 'overlay'
                ? ''
                : 'text-message-action hover:bg-message-action-surface hover:text-message-action-hover'
        "
        :aria-label="ariaLabel"
        @click.stop="handler"
    >
        <AppIcon :name="icon" class="size-3.5" />
    </Button>
</template>

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import type { AppIconName } from '@components/appIconMap';
    import { Button } from '@components/ui/button';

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
