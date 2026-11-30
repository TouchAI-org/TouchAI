<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiSonner',
    });

    import { Toaster } from 'vue-sonner';

    import { t } from '@/i18n';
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
    />
</template>

<style>
    /*
     * useAlert mounts a second notification renderer directly under body. Put the
     * settings offset on the root so that detached renderer inherits the same
     * titlebar-safe position without duplicating timers or renderer state.
     */
    :root[data-window-surface='settings'] {
        --window-notification-top: calc(
            var(--spacing-window-gutter) + var(--spacing-settings-titlebar) +
                var(--spacing-notification-titlebar-clearance)
        );
    }

    :root[data-window-surface='settings'][data-window-maximized='true'] {
        --window-notification-top: calc(
            var(--spacing-settings-titlebar) + var(--spacing-notification-titlebar-clearance)
        );
    }

    .notification-stack[data-sonner-toaster][data-x-position='center'] {
        width: var(--width);
        left: 50%;
        right: auto;
        transform: translateX(-50%);
        font-family: var(--font-serif);
        /* Keep entering and leaving notifications below the titlebar too. */
        clip-path: inset(0 calc(var(--spacing) * -6) -100vh);
    }

    .notification-stack [data-sonner-toast] {
        left: 50%;
        translate: -50% 0;
        display: flex;
        align-items: center;
        gap: calc(var(--spacing) * 2);
        width: max-content;
        max-width: 100%;
        min-height: calc(var(--spacing) * 9);
        padding: calc(var(--spacing) * 1.5) calc(var(--spacing) * 3);
        border: 0.5px solid var(--color-hairline);
        border-radius: var(--radius-notification);
        background: var(--color-notification);
        color: var(--color-popover-foreground);
        box-shadow: var(--shadow-popover);
        backdrop-filter: blur(var(--blur-notification));
        font-size: var(--text-sm);
        font-weight: var(--font-weight-normal);
        line-height: calc(var(--spacing) * 5);
        transition-duration: var(--duration-fast);
        transition-timing-function: var(--ease-smooth-out);
    }

    .notification-stack [data-sonner-toast][data-removed='true'] {
        transition-duration: var(--duration-quick);
    }

    .notification-stack [data-sonner-toast]:focus-visible {
        background: var(--color-focus-surface);
        box-shadow: var(--shadow-popover);
    }

    .notification-stack [data-content] {
        min-width: 0;
        flex: 1;
    }

    .notification-stack [data-icon] {
        display: flex;
        width: calc(var(--spacing) * 4);
        height: calc(var(--spacing) * 4);
        align-items: center;
        justify-content: center;
        flex: none;
    }

    .notification-stack [data-icon] svg {
        width: 100%;
        height: 100%;
    }

    .notification-stack [data-type='success'] [data-icon] {
        color: var(--color-status-success);
    }

    .notification-stack [data-type='error'] [data-icon] {
        color: var(--color-status-danger);
    }

    .notification-stack [data-type='warning'] [data-icon] {
        color: var(--color-status-warning);
    }

    .notification-stack [data-type='info'] [data-icon] {
        color: var(--color-status-running);
    }

    .notification-stack [data-close-button] {
        position: static;
        order: 3;
        display: inline-flex;
        width: calc(var(--spacing) * 5);
        height: calc(var(--spacing) * 5);
        flex: none;
        align-items: center;
        justify-content: center;
        transform: none;
        border: 0;
        border-radius: var(--radius-full);
        background: transparent;
        color: var(--color-text-tertiary);
        transition: background-color var(--duration-quick) var(--ease-smooth-out);
    }

    .notification-stack [data-close-button]:focus-visible {
        background: var(--color-focus-surface);
        color: var(--color-text-primary);
    }

    @media (hover: hover) {
        .notification-stack [data-close-button]:hover {
            background: var(--color-row-hover);
            color: var(--color-text-primary);
        }
    }

    .notification-stack [data-sonner-toast][data-expanded='false'][data-front='false'] > * {
        opacity: 0;
    }
</style>
