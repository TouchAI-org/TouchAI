<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiEmptyState',
    });

    import AppIcon from '@components/AppIcon.vue';
    import type { AppIconName } from '@components/appIconMap';
    import type { HTMLAttributes } from 'vue';
    import { computed } from 'vue';

    import { cn } from '@/lib/utils';

    /*
     * Unified 4-size x 5-type EmptyState primitive (DESIGN.md § 4.1, § 5.5).
     * Serves as Channel 4 for unavailable/offline/permission-blocked sections.
     */
    export type EmptyStateSize = 'inline' | 'compact' | 'default' | 'page';
    export type EmptyStateType = 'empty' | 'search' | 'error' | 'offline' | 'permission';

    const DEFAULT_ICONS: Record<EmptyStateType, AppIconName> = {
        empty: 'inbox',
        search: 'search',
        error: 'x-circle',
        offline: 'wifi-off',
        permission: 'shield-alert',
    };

    const props = withDefaults(
        defineProps<{
            title: string;
            description?: string;
            icon?: AppIconName;
            size?: EmptyStateSize;
            type?: EmptyStateType;
            class?: HTMLAttributes['class'];
        }>(),
        {
            description: undefined,
            icon: undefined,
            size: 'default',
            type: 'empty',
            class: '',
        }
    );

    const resolvedIcon = computed<AppIconName>(() => props.icon ?? DEFAULT_ICONS[props.type]);
    const isInline = computed(() => props.size === 'inline');

    const containerClass = computed(() => {
        switch (props.size) {
            case 'inline':
                return 'flex min-w-0 items-center justify-center gap-2.5 px-4 py-3 text-left';
            case 'compact':
                return 'flex min-w-0 flex-col items-center justify-center px-6 py-5 text-center';
            case 'page':
                return 'flex min-h-72 min-w-0 flex-col items-center justify-center px-6 py-16 text-center';
            default:
                return 'flex min-w-0 flex-col items-center justify-center px-6 py-12 text-center';
        }
    });

    const iconShellClass = computed(() => {
        const tone =
            props.type === 'error'
                ? 'bg-status-danger-surface text-status-danger'
                : props.type === 'offline' || props.type === 'permission'
                  ? 'bg-status-warning-surface text-status-warning'
                  : 'bg-surface-sunken text-text-heading';
        const box = isInline.value ? 'size-8 rounded-control' : 'size-12 rounded-panel';
        return cn('flex shrink-0 items-center justify-center', box, tone);
    });
</script>

<template>
    <div
        :role="type === 'error' ? 'alert' : 'status'"
        :aria-live="type === 'error' ? 'assertive' : 'polite'"
        data-testid="empty-state"
        :data-empty-type="type"
        :data-empty-size="size"
        :class="cn(containerClass, props.class)"
    >
        <span :class="iconShellClass" aria-hidden="true">
            <AppIcon :name="resolvedIcon" :class="isInline ? 'size-4' : 'size-5'" />
        </span>

        <div v-if="isInline" class="min-w-0 flex-1">
            <p class="max-w-full text-compact font-medium break-words text-text-heading">
                {{ title }}
            </p>
            <p
                v-if="description || $slots.description"
                class="mt-0.5 max-w-full text-caption leading-5 break-words text-text-tertiary"
            >
                <slot name="description">{{ description }}</slot>
            </p>
        </div>

        <template v-else>
            <p class="mt-6 max-w-full text-base font-medium break-words text-text-heading">
                {{ title }}
            </p>
            <p
                v-if="description || $slots.description"
                class="mt-3 max-w-md text-sm leading-6 break-words text-text-tertiary"
            >
                <slot name="description">{{ description }}</slot>
            </p>
        </template>

        <div
            v-if="$slots.actions"
            :class="
                isInline
                    ? 'flex shrink-0 items-center gap-2'
                    : 'mt-6 flex flex-wrap items-center justify-center gap-2'
            "
        >
            <slot name="actions" />
        </div>
    </div>
</template>
