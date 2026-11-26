<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import EmptyState from '@components/EmptyState.vue';
    import { Switch } from '@components/ui/switch';
    import { Tooltip } from '@components/ui/tooltip';
    import { computed } from 'vue';

    import { t } from '@/i18n';

    import {
        type BuiltInToolEntity,
        getBuiltInToolDisplayName,
        getBuiltInToolSummary,
    } from '../types';
    interface Props {
        tools: BuiltInToolEntity[];
        selectedToolId: string | null;
        togglingToolIds?: Set<number>;
    }

    interface Emits {
        (e: 'select', tool: BuiltInToolEntity): void;
        (e: 'toggle-enabled', toolId: number, enabled: boolean): void;
    }

    const props = defineProps<Props>();
    const emit = defineEmits<Emits>();

    const sortedTools = computed(() =>
        [...props.tools].sort((left, right) => Number(right.enabled) - Number(left.enabled))
    );
</script>

<template>
    <div class="settings-scrollbar flex-1 space-y-1 overflow-y-auto p-4 pt-5">
        <EmptyState
            v-if="sortedTools.length === 0"
            :title="t('settings.builtInTools.list.empty')"
            :description="t('settings.builtInTools.list.emptyDescription')"
            icon="tool"
        />

        <div
            v-for="tool in sortedTools"
            :key="tool.tool_id"
            :class="[
                'w-full cursor-pointer rounded-card border px-3 py-2.5 text-left transition-colors',
                selectedToolId === tool.tool_id
                    ? 'settings-item-selected'
                    : 'settings-item-unselected',
            ]"
            @click="emit('select', tool)"
        >
            <div class="flex items-start justify-between gap-2">
                <div class="min-w-0 flex-1">
                    <h3
                        class="truncate text-compact font-normal text-text-heading"
                        data-no-i18n="true"
                        translate="no"
                    >
                        {{ getBuiltInToolDisplayName(tool) }}
                    </h3>
                    <p class="mt-1 text-xs leading-5 break-words text-text-tertiary">
                        {{ getBuiltInToolSummary(tool.tool_id, tool.description) }}
                    </p>
                </div>
                <Tooltip as-child :text="t('settings.builtInTools.toggleEnabled')">
                    <Switch
                        :aria-label="t('settings.builtInTools.toggleEnabled')"
                        size="sm"
                        class="mt-0.5"
                        :model-value="tool.enabled === 1"
                        :disabled="togglingToolIds?.has(tool.id)"
                        @update:model-value="emit('toggle-enabled', tool.id, !tool.enabled)"
                    />
                </Tooltip>
            </div>
        </div>
    </div>
</template>
