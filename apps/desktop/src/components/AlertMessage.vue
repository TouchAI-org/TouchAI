<!-- Copyright (c) 2025-2026. Qian Cheng. Licensed under GPL v3 -->

<script setup lang="ts">
    import { Sonner } from '@components/ui/sonner';
    import { claimSonnerHost, releaseSonnerHost } from '@components/ui/sonner/hostRegistry';
    import ToastMessage from '@components/ui/sonner/ToastMessage.vue';
    import { markRaw, onUnmounted } from 'vue';
    import { toast } from 'vue-sonner';

    type AlertId = string | number;

    interface AlertProps {
        id: AlertId;
        type: 'success' | 'error' | 'warning' | 'info';
        message: string;
        duration?: number;
    }

    const messageComponent = markRaw(ToastMessage);
    const ownerToken = Symbol('alert-message-host');
    const isSonnerOwner = claimSonnerHost(ownerToken);

    onUnmounted(() => {
        if (isSonnerOwner) {
            releaseSonnerHost(ownerToken);
        }
    });

    const show = (type: AlertProps['type'], message: string, duration: number = 3000): AlertId => {
        const options = { duration, componentProps: { message } };
        return type === 'success'
            ? toast.success(messageComponent, options)
            : type === 'error'
              ? toast.error(messageComponent, options)
              : type === 'warning'
                ? toast.warning(messageComponent, options)
                : toast.info(messageComponent, options);
    };

    const close = (id: AlertId) => {
        toast.dismiss(id);
    };

    const success = (message: string, duration?: number) => show('success', message, duration);
    const error = (message: string, duration?: number) => show('error', message, duration);
    const warning = (message: string, duration?: number) => show('warning', message, duration);
    const info = (message: string, duration?: number) => show('info', message, duration);

    defineExpose({
        show,
        close,
        success,
        error,
        warning,
        info,
    });
</script>

<template>
    <Sonner v-if="isSonnerOwner" />
</template>
