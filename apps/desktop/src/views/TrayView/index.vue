<!-- Copyright (c) 2025-2026. Qian Cheng. Licensed under GPL v3 -->

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import type { AppIconName } from '@components/appIconMap';
    import { onMounted, onUnmounted } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import { useTrayWindowApi } from '@/app/api/windows/presentation';
    import { type MessageKey, t } from '@/i18n';

    defineOptions({
        name: 'TrayMenuView',
    });

    interface MenuItem {
        id: string;
        icon: AppIconName;
        labelKey: MessageKey;
        action: () => void;
    }

    const menuItems: MenuItem[] = [
        {
            id: 'show-window',
            icon: 'search',
            labelKey: 'tray.show',
            action: showMainWindow,
        },
        {
            id: 'settings',
            icon: 'settings',
            labelKey: 'tray.settings',
            action: openSettings,
        },
        {
            id: 'quit',
            icon: 'x-circle',
            labelKey: 'tray.exit',
            action: quitApp,
        },
    ];
    const tray = useTrayWindowApi();
    let disposed = false;
    let unlistenBlur: (() => void) | null = null;

    onMounted(async () => {
        try {
            const stop = await tray.onBlur(() => {
                void closeTrayMenu();
            });
            if (disposed) stop();
            else unlistenBlur = stop;
        } catch (error) {
            log.error('[TrayMenu] Failed to setup focus listener:', error);
        }
    });

    onUnmounted(() => {
        disposed = true;
        unlistenBlur?.();
        unlistenBlur = null;
        void closeTrayMenu();
    });

    if (import.meta.hot) {
        import.meta.hot.dispose(() => {
            void closeTrayMenu();
        });
    }

    async function showMainWindow() {
        try {
            await tray.showSearch();
        } catch (error) {
            log.error('[TrayMenu] Error showing main window:', error);
        }

        closeTrayMenu().then(() => {});
    }

    async function openSettings() {
        try {
            try {
                await tray.openSettings();
            } catch (error) {
                log.error('Failed to open settings:', error);
            }

            closeTrayMenu().then();
        } catch (error) {
            log.error('Failed to open settings:', error);
        }
    }

    async function quitApp() {
        try {
            await tray.quit();
        } catch (error) {
            log.error('Failed to quit app:', error);
        }

        closeTrayMenu().then();
    }

    async function closeTrayMenu() {
        try {
            await tray.closeMenu();
        } catch (error) {
            log.error('Failed to close tray menu:', error);
        }
    }
</script>

<template>
    <div class="window-frame h-full w-full bg-transparent">
        <div
            class="tray-menu-container hairline flex h-full w-full flex-col overflow-hidden rounded-window bg-surface-raised shadow-window-ambient"
            data-tooltip-boundary="window"
        >
            <div
                v-for="(item, index) in menuItems"
                :key="item.id"
                :class="[
                    'flex min-h-0 flex-1 cursor-pointer items-center gap-3 px-4 text-sm text-text-primary transition-colors',
                    'hover:bg-surface-hover hover:text-text-primary',
                    index < menuItems.length - 1 ? 'hairline-b' : '',
                ]"
                @click="item.action()"
            >
                <AppIcon :name="item.icon" class="h-4 w-4" />
                <span>{{ t(item.labelKey) }}</span>
            </div>
        </div>
    </div>
</template>
