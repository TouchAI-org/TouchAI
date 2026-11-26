<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { Tooltip, TooltipTrigger } from '@components/ui/tooltip';
    import { inject } from 'vue';

    import { windowChromeApiKey } from '@/app/api/windows/presentation';
    import { t } from '@/i18n';

    interface Props {
        title?: string;
        showLogo?: boolean;
        showMinimize?: boolean;
        showMaximize?: boolean;
        showClose?: boolean;
    }

    withDefaults(defineProps<Props>(), {
        title: 'TouchAI',
        showLogo: true,
        showMinimize: true,
        showMaximize: false,
        showClose: true,
    });

    const currentWindow = inject(windowChromeApiKey, null);

    const handleMinimize = async () => {
        await currentWindow?.minimize();
    };

    const handleClose = async () => {
        await currentWindow?.close();
    };
</script>

<template>
    <div
        class="flex h-10 w-full items-center justify-between bg-canvas px-4 select-none"
        data-testid="app-titlebar"
        data-tauri-drag-region
    >
        <div class="flex items-center gap-2" data-tauri-drag-region>
            <span class="text-sm font-medium text-text-heading" data-tauri-drag-region>
                {{ title }}
            </span>
        </div>

        <div class="flex items-center gap-1">
            <Tooltip :text="t('window.minimize')">
                <TooltipTrigger as-child>
                    <button
                        v-if="showMinimize"
                        data-tauri-drag-region="false"
                        class="flex h-8 w-8 items-center justify-center rounded-md text-text-tertiary transition-colors hover:bg-surface-hover hover:text-text-secondary focus-visible:bg-surface-hover focus-visible:text-text-primary"
                        :aria-label="t('window.minimize')"
                        @click="handleMinimize"
                    >
                        <AppIcon name="minimize" class="h-4 w-4" />
                    </button>
                </TooltipTrigger>
            </Tooltip>

            <Tooltip :text="t('window.close')">
                <TooltipTrigger as-child>
                    <button
                        v-if="showClose"
                        data-tauri-drag-region="false"
                        class="flex h-8 w-8 items-center justify-center rounded-md text-text-tertiary transition-colors hover:bg-status-danger-surface hover:text-status-danger focus-visible:bg-status-danger-surface focus-visible:text-status-danger"
                        :aria-label="t('window.close')"
                        @click="handleClose"
                    >
                        <AppIcon name="close" class="h-4 w-4" />
                    </button>
                </TooltipTrigger>
            </Tooltip>
        </div>
    </div>
</template>
