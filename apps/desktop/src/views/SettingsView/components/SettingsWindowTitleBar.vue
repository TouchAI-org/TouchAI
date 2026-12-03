<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { onBeforeUnmount, onMounted, ref } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import { type StopWindowListener, useWindowChromeApi } from '@/app/api/windows/presentation';
    import { t } from '@/i18n';

    const currentWindow = useWindowChromeApi();
    const isWindowMaximized = ref(false);
    let unlistenResized: StopWindowListener | null = null;
    let unmounted = false;
    let syncRevision = 0;

    const syncWindowMaximized = async () => {
        if (!currentWindow) return;
        const revision = ++syncRevision;
        try {
            const maximized = await currentWindow.isMaximized();
            if (!unmounted && revision === syncRevision) isWindowMaximized.value = maximized;
        } catch (error) {
            log.warn('[SettingsWindowTitleBar] Failed to read window state:', error);
        }
    };

    onMounted(() => {
        if (!currentWindow) return;
        void currentWindow
            .onResized(() => {
                void syncWindowMaximized();
            })
            .then((unlisten) => {
                if (unmounted) unlisten();
                else unlistenResized = unlisten;
                void syncWindowMaximized();
            })
            .catch((error) => {
                log.warn('[SettingsWindowTitleBar] Failed to listen for resize:', error);
                void syncWindowMaximized();
            });
    });

    onBeforeUnmount(() => {
        unmounted = true;
        unlistenResized?.();
    });

    const handleMinimize = async () => {
        await currentWindow?.minimize();
    };

    const handleToggleMaximize = async () => {
        if (!currentWindow) {
            return;
        }

        const maximized = await currentWindow.isMaximized();
        if (maximized) {
            await currentWindow.unmaximize();
            ++syncRevision;
            isWindowMaximized.value = false;
            return;
        }

        await currentWindow.maximize();
        ++syncRevision;
        isWindowMaximized.value = true;
    };

    const handleClose = async () => {
        await currentWindow?.close();
    };
</script>

<template>
    <header
        class="flex h-settings-titlebar w-full shrink-0 items-center justify-end select-none"
        data-testid="settings-window-titlebar"
        data-tauri-drag-region
    >
        <div class="flex h-full items-center" data-testid="settings-window-controls">
            <button
                type="button"
                data-testid="settings-window-minimize"
                data-focus-managed
                data-tauri-drag-region="false"
                class="settings-window-control"
                :aria-label="t('window.minimize')"
                @click="handleMinimize"
            >
                <AppIcon name="minimize" class="h-3.5 w-3.5" />
            </button>

            <button
                type="button"
                data-testid="settings-window-maximize"
                data-focus-managed
                data-tauri-drag-region="false"
                class="settings-window-control"
                :aria-label="isWindowMaximized ? t('window.restore') : t('window.maximize')"
                @click="handleToggleMaximize"
            >
                <AppIcon
                    :name="isWindowMaximized ? 'restore-square' : 'maximize-square'"
                    class="h-3.5 w-3.5"
                    :class="isWindowMaximized ? '-scale-x-100' : ''"
                />
            </button>

            <button
                type="button"
                data-testid="settings-window-close"
                data-focus-managed
                data-tauri-drag-region="false"
                class="settings-window-control settings-window-control--close"
                :aria-label="t('window.close')"
                @click="handleClose"
            >
                <AppIcon name="close" class="h-3.5 w-3.5" />
            </button>
        </div>
    </header>
</template>

<style scoped>
    .settings-window-control {
        --settings-window-control-hover: var(--color-surface-hover);
        --settings-window-control-foreground: var(--color-text-heading);
        display: grid;
        width: calc(var(--spacing) * 11);
        height: 100%;
        place-items: center;
        color: var(--color-text-tertiary);
        outline: none;
        transition:
            background-color var(--duration-quick) var(--ease-smooth-out),
            color var(--duration-quick) var(--ease-smooth-out);
    }

    .settings-window-control--close {
        --settings-window-control-hover: var(--color-control-danger-hover);
        --settings-window-control-foreground: var(--color-text-inverse);
    }

    .settings-window-control:focus-visible {
        color: var(--color-text-heading);
        background-color: var(--color-focus-surface);
    }

    @media (hover: hover) {
        .settings-window-control:hover {
            color: var(--settings-window-control-foreground);
            background-color: var(--settings-window-control-hover);
        }
    }
</style>
