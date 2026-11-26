<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiSonner',
    });

    import { Toaster } from 'vue-sonner';
</script>

<template>
    <Toaster
        position="top-center"
        :duration="3000"
        :close-button="true"
        :offset="{ top: 'var(--window-notification-top, 56px)' }"
        :toast-options="{
            class: 'hairline rounded-panel bg-popover px-4 py-3 shadow-popover font-serif text-sm text-popover-foreground',
            classes: {
                closeButton:
                    'rounded-control p-1 text-text-tertiary transition-colors hover:bg-row-hover hover:text-text-primary',
                success: 'text-status-success',
                error: 'text-status-danger',
                warning: 'text-status-warning',
                info: 'text-status-running',
            },
        }"
    />
</template>
