<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import type { AppIconName } from '@components/appIconMap';
    import { useContentMotion } from '@composables/useContentMotion';
    import {
        AlertDialogDescription,
        AlertDialogTitle,
        DialogDescription,
        DialogTitle,
    } from 'reka-ui';

    const vContentMotion = useContentMotion();
    withDefaults(
        defineProps<{
            title: string;
            message?: string;
            icon: AppIconName;
            spinning?: boolean;
            alert?: boolean;
            descriptionHidden?: boolean;
            messageTestId?: string;
        }>(),
        {
            message: '',
            spinning: false,
            alert: false,
            descriptionHidden: false,
            messageTestId: undefined,
        }
    );
</script>

<template>
    <div class="flex min-w-0 flex-col items-center text-center">
        <div
            class="mb-4 flex size-12 shrink-0 items-center justify-center rounded-full bg-surface-sunken text-text-heading"
            aria-hidden="true"
        >
            <Transition name="t-icon" mode="out-in">
                <span :key="icon" class="flex">
                    <AppIcon :name="icon" class="size-6" :class="{ 'animate-spin': spinning }" />
                </span>
            </Transition>
        </div>
        <component
            :is="alert ? AlertDialogTitle : DialogTitle"
            v-content-motion="title"
            class="font-serif text-base font-semibold text-text-heading"
        >
            {{ title }}
        </component>
        <component
            :is="alert ? AlertDialogDescription : DialogDescription"
            :class="
                descriptionHidden || !message
                    ? 'sr-only'
                    : 'mt-2 max-w-full text-compact break-words whitespace-pre-line text-text-secondary'
            "
            :data-testid="messageTestId"
        >
            {{ message || title }}
        </component>
    </div>
</template>
