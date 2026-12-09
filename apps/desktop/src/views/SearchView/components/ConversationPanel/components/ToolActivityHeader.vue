<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import type { AppIconName } from '@components/appIconMap';
    import ActivityLabel from '@components/ui/activity-label/ActivityLabel.vue';

    defineProps<{
        active: boolean;
        verb?: string;
        summary: string;
        summaryIsPayload?: boolean;
        selectable?: boolean;
        icon?: AppIconName;
        duration?: string | null;
    }>();
</script>

<template>
    <span class="tool-call-log-line">
        <span v-if="icon" class="tool-call-log-icon">
            <AppIcon :name="icon" class="size-3.5" aria-hidden="true" />
        </span>
        <ActivityLabel
            :active="active"
            :class="verb ? 'tool-call-log-verb' : 'tool-call-log-content'"
            :data-no-i18n="!verb && summaryIsPayload ? 'true' : undefined"
            :translate="!verb && summaryIsPayload ? 'no' : undefined"
        >
            {{ verb || summary }}
        </ActivityLabel>
        <span
            v-if="verb && (summary || $slots.summary)"
            class="tool-call-log-content"
            :class="{ 'cursor-pointer select-text': selectable }"
            :data-no-i18n="summaryIsPayload ? 'true' : undefined"
            :translate="summaryIsPayload ? 'no' : undefined"
        >
            <slot name="summary">{{ summary }}</slot>
        </span>
        <span v-if="$slots.badge || duration" class="tool-call-log-tail">
            <slot name="badge" />
            <span v-if="duration" class="tool-call-log-duration" data-no-i18n="true" translate="no">
                {{ `(${duration})` }}
            </span>
        </span>
    </span>
</template>
