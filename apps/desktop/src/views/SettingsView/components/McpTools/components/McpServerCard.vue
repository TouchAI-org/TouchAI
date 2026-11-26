<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import { Switch } from '@components/ui/switch';
    import { Tooltip } from '@components/ui/tooltip';
    import { useConfirm } from '@composables/useConfirm';
    import { computed } from 'vue';

    import type { McpServerEntity } from '@/app/api/tools/mcpAdministration';
    import { t } from '@/i18n';
    import { useMcpAdministrationStore as useMcpStore } from '@/stores/mcpAdministration';
    interface Props {
        server: McpServerEntity;
        selected: boolean;
        isToggling?: boolean;
    }

    interface Emits {
        (e: 'toggle-enabled', serverId: number): void;
        (e: 'delete'): void;
        (e: 'context-menu', event: MouseEvent): void;
    }

    const props = defineProps<Props>();
    const emit = defineEmits<Emits>();

    const { confirm } = useConfirm();
    const mcpStore = useMcpStore();
    const status = computed(() => mcpStore.getServerStatus(props.server.id));

    const handleToggleEnabled = () => {
        emit('toggle-enabled', props.server.id);
    };

    const handleDelete = async () => {
        const confirmed = await confirm({
            title: t('settings.ai.confirmDeleteTitle'),
            message: t('settings.mcp.servers.deleteConfirmMessage', {
                serverName: props.server.name,
            }),
            type: 'danger',
            confirmText: t('common.delete'),
            cancelText: t('common.cancel'),
        });

        if (confirmed) {
            emit('delete');
        }
    };

    const handleContextMenu = (event: MouseEvent) => {
        event.preventDefault();
        emit('context-menu', event);
    };

    const statusColor = computed(() => {
        switch (status.value) {
            case 'connected':
                return 'bg-status-success';
            case 'connecting':
                return 'bg-status-warning';
            case 'disconnected':
                return 'bg-text-tertiary';
            case 'error':
                return 'bg-status-danger';
            default:
                return 'bg-text-tertiary';
        }
    });

    const statusText = computed(() => {
        switch (status.value) {
            case 'connected':
                return t('settings.mcp.status.connected');
            case 'connecting':
                return t('settings.mcp.status.connecting');
            case 'disconnected':
                return t('settings.mcp.status.disconnected');
            case 'error':
                return t('settings.mcp.status.error');
            default:
                return t('settings.mcp.status.unknown');
        }
    });

    const transportBadgeText = computed(() => {
        switch (props.server.transport_type) {
            case 'stdio':
                return 'Stdio';
            case 'sse':
                return 'SSE';
            case 'http':
                return 'HTTP';
            default:
                return t('settings.mcp.status.unknown');
        }
    });

    defineExpose({ handleDelete });
</script>

<template>
    <button
        :class="[
            'w-full rounded-card border px-3 py-2.5 text-left transition-colors',
            selected ? 'settings-item-selected' : 'settings-item-unselected',
        ]"
        @contextmenu="handleContextMenu"
    >
        <div class="flex items-start justify-between gap-2">
            <div class="min-w-0 flex-1">
                <h3 class="truncate text-compact font-normal text-text-heading">
                    {{ server.name }}
                </h3>
                <div class="mt-1 flex items-center gap-2">
                    <div class="flex items-center gap-1.5">
                        <div :class="['h-2 w-2 rounded-full', statusColor]" />
                        <span class="text-xs text-text-tertiary">{{ statusText }}</span>
                    </div>
                    <span
                        :class="[
                            'rounded px-1.5 py-0.5 font-mono text-xs font-medium',
                            'bg-badge-surface text-badge-foreground ring-1 ring-badge-border',
                        ]"
                    >
                        {{ transportBadgeText }}
                    </span>
                    <span
                        v-if="server.version"
                        class="rounded bg-surface-sunken px-1.5 py-0.5 font-mono text-xs font-medium text-text-secondary ring-1 ring-border"
                    >
                        {{ server.version }}
                    </span>
                </div>
            </div>

            <div class="flex items-center gap-1">
                <Tooltip as-child :text="t('settings.builtInTools.toggleEnabled')">
                    <Switch
                        :aria-label="t('settings.builtInTools.toggleEnabled')"
                        size="sm"
                        :model-value="server.enabled === 1"
                        :disabled="isToggling"
                        @update:model-value="handleToggleEnabled"
                    />
                </Tooltip>
            </div>
        </div>
    </button>
</template>
