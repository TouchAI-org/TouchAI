<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiSonner',
    });

    import AppIcon from '@components/AppIcon.vue';
    import { onUnmounted } from 'vue';
    import { Toaster } from 'vue-sonner';

    import { t } from '@/i18n';

    import { claimSonnerHost, releaseSonnerHost } from './hostRegistry';

    const hostToken = Symbol('ui-sonner');
    claimSonnerHost(hostToken);

    onUnmounted(() => {
        releaseSonnerHost(hostToken);
    });
</script>

<template>
    <Toaster
        class="notification-stack"
        position="top-center"
        :duration="3000"
        :close-button="true"
        :gap="8"
        :visible-toasts="3"
        :offset="{ top: 'var(--window-notification-top, 56px)' }"
        :mobile-offset="{ top: 'var(--window-notification-top, 56px)' }"
        :style="{
            '--width': 'min(var(--container-notification), calc(100vw - var(--spacing) * 12))',
        }"
        :toast-options="{
            unstyled: true,
            closeButtonAriaLabel: t('window.close'),
        }"
    >
        <template #success-icon>
            <AppIcon name="check-circle" class="size-4" />
        </template>
        <template #error-icon>
            <AppIcon name="x-circle" class="size-4" />
        </template>
        <template #warning-icon>
            <AppIcon name="exclamation-triangle" class="size-4" />
        </template>
        <template #info-icon>
            <AppIcon name="information-circle" class="size-4" />
        </template>
        <template #loading-icon>
            <AppIcon name="loader" class="size-4 animate-spin" />
        </template>
        <template #close-icon>
            <AppIcon name="close" class="size-3.5" />
        </template>
    </Toaster>
</template>
