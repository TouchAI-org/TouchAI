<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import { ListAddRow } from '@components/ui/list-row';
    import { useScrollFade } from '@composables/useScrollFade';
    import { computed, onMounted, ref } from 'vue';

    import type { McpServerEntity } from '@/app/api/tools/mcpAdministration';
    import { t } from '@/i18n';
    import { useMcpAdministrationStore as useMcpStore } from '@/stores/mcpAdministration';

    import McpServerCard from './McpServerCard.vue';
    interface Props {
        selectedServer: McpServerEntity | null;
        togglingServers: Set<number>;
    }

    interface Emits {
        (e: 'select', server: McpServerEntity | null): void;
        (e: 'toggle-enabled', serverId: number): void;
        (e: 'delete', serverId: number): void;
        (e: 'context-menu', serverId: number, event: MouseEvent): void;
    }

    const props = defineProps<Props>();
    const emit = defineEmits<Emits>();

    const mcpStore = useMcpStore();
    const servers = computed(() => mcpStore.servers);
    const loading = computed(() => mcpStore.loading);
    const newServer = ref<Partial<McpServerEntity> | null>(null);
    const listRef = ref<HTMLElement | null>(null);
    const { scrollFadeStyle } = useScrollFade(listRef);

    const selectFirstServerIfNeeded = () => {
        if (servers.value.length > 0 && !props.selectedServer && !newServer.value) {
            emit('select', servers.value[0]!);
        }
    };

    const loadServers = async () => {
        await mcpStore.loadServers();

        // 如果有服务器且当前没有选中任何服务器，自动选中第一个
        selectFirstServerIfNeeded();
    };

    const handleSelect = (server: McpServerEntity) => {
        // 如果正在新建服务器，点击其他服务器时取消新建
        if (newServer.value) {
            newServer.value = null;
        }
        emit('select', server);
    };

    const handleToggleEnabled = (serverId: number) => {
        emit('toggle-enabled', serverId);
    };

    const handleDelete = (serverId: number) => {
        emit('delete', serverId);
    };

    const handleContextMenu = (serverId: number, event: MouseEvent) => {
        emit('context-menu', serverId, event);
    };

    const addNewServer = () => {
        // 创建临时新服务器对象
        newServer.value = {
            id: -1, // 临时 ID
            name: '',
            transport_type: 'stdio',
            command: null,
            args: null,
            env: null,
            cwd: null,
            url: null,
            headers: null,
            enabled: 1,
            tool_timeout: 30000,
            last_connected_at: null,
            last_error: null,
            version: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
        };

        // 自动选中新服务器
        emit('select', newServer.value as McpServerEntity);
    };

    const handleServerSaved = async () => {
        const previousIds = new Set(servers.value.map((server) => server.id));
        newServer.value = null;
        await loadServers();
        if (servers.value.length > 0) {
            emit(
                'select',
                servers.value.find((server) => !previousIds.has(server.id)) ??
                    servers.value[servers.value.length - 1]!
            );
        }
    };

    const handleServerCancelled = () => {
        newServer.value = null;
        // 如果有其他服务器，选中第一个
        if (servers.value.length > 0) {
            emit('select', servers.value[0]!);
        } else {
            emit('select', null);
        }
    };

    onMounted(() => {
        // 父级分区已经完成 store 初始化时，直接复用内存中的列表，避免刚进入面板就重复查询。
        if (mcpStore.initialized) {
            selectFirstServerIfNeeded();
            return;
        }
        loadServers();
    });

    defineExpose({ loadServers, addNewServer, handleServerCancelled, handleServerSaved });
</script>

<template>
    <div
        ref="listRef"
        class="settings-scrollbar flex-1 space-y-2 overflow-y-auto p-4"
        data-scroll-fade
        :style="scrollFadeStyle"
    >
        <div v-if="loading" class="space-y-2">
            <div
                v-for="i in 3"
                :key="i"
                class="h-20 animate-pulse rounded-card bg-surface-sunken"
            />
        </div>

        <div v-else class="space-y-2">
            <!-- 新服务器编辑卡片 -->
            <div v-if="newServer" class="settings-item-selected rounded-card border p-4">
                <p class="text-reading font-normal text-text-heading">
                    {{ t('settings.mcp.servers.new') }}
                </p>
                <p class="mt-1 text-xs text-text-tertiary">
                    {{ t('settings.mcp.servers.fillConfigOnRight') }}
                </p>
            </div>

            <!-- 现有服务器列表 -->
            <McpServerCard
                v-for="server in servers"
                :key="server.id"
                :server="server"
                :selected="selectedServer?.id === server.id"
                :is-toggling="togglingServers.has(server.id)"
                @click="handleSelect(server)"
                @toggle-enabled="handleToggleEnabled"
                @delete="handleDelete(server.id)"
                @context-menu="handleContextMenu(server.id, $event)"
            />
            <ListAddRow
                :label="t('settings.mcp.servers.addButton')"
                data-testid="settings-add-mcp-server-button"
                @click="addNewServer"
            />
        </div>
    </div>
</template>
