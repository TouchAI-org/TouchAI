<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import AlertMessage from '@components/AlertMessage.vue';
    import EmptyState from '@components/EmptyState.vue';
    import { Button } from '@components/ui/button';
    import { Tooltip } from '@components/ui/tooltip';
    import { useContextMenu } from '@composables/useContextMenu.ts';
    import { useScrollbarStabilizer } from '@composables/useScrollbarStabilizer';
    import { useScrollFade } from '@composables/useScrollFade';
    import { computed, onMounted, onUnmounted, ref, watch } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import { useMcpApi } from '@/app/api/tools/mcp';
    import type { McpServerEntity } from '@/app/api/tools/mcpAdministration';
    import { useMcpAdministrationApi } from '@/app/api/tools/mcpAdministration';
    import { useMcpAdministrationStore as useMcpStore } from '@/stores/mcpAdministration';

    import SectionTabs, { type SectionTabItem } from '../SectionTabs.vue';

    const { deleteMcpServer, updateMcpServer } = useMcpAdministrationApi();
    defineOptions({
        name: 'SettingsMcpToolsSection',
    });
    import { t } from '@/i18n';

    import { useSettingsResizablePanel } from '../../composables/useSettingsResizablePanel';
    import McpServerConfig from './components/McpServerConfig.vue';
    import McpServerList from './components/McpServerList.vue';
    import McpToolList from './components/McpToolList.vue';
    import McpToolLogViewer from './components/McpToolLogViewer.vue';
    const alertMessage = ref<InstanceType<typeof AlertMessage> | null>(null);
    const {
        handleResizeKeyDown,
        handleResizePointerDown,
        panelMaxWidth,
        panelMinWidth,
        panelStyle,
        panelWidth,
    } = useSettingsResizablePanel();
    const selectedServer = ref<McpServerEntity | null>(null);
    const activeTab = ref<'config' | 'tools' | 'logs'>('config');
    const serverListRef = ref<InstanceType<typeof McpServerList> | null>(null);
    const tabContentRef = ref<HTMLElement | null>(null);
    useScrollbarStabilizer(tabContentRef);
    const { scrollFadeStyle } = useScrollFade(tabContentRef);
    const togglingServers = ref<Set<number>>(new Set());
    const activeCleanups = new Set<() => void>();
    const tabs = computed<SectionTabItem<'config' | 'tools' | 'logs'>[]>(() => [
        { value: 'config', label: t('settings.builtInTools.tabs.config') },
        { value: 'tools', label: t('settings.mcp.tabs.tools') },
        { value: 'logs', label: t('settings.mcp.tabs.logs') },
    ]);

    // 组件卸载时清理所有活跃的侦听器，避免内存泄漏。
    onUnmounted(() => {
        for (const cleanup of activeCleanups) {
            cleanup();
        }
        activeCleanups.clear();
    });

    const mcpStore = useMcpStore();
    const mcp = useMcpApi();
    const { getServerStatus } = mcpStore;
    const showServerPanel = computed(
        () => mcpStore.servers.length > 0 || selectedServer.value?.id === -1
    );

    const getErrorMessage = (
        error: unknown,
        fallback = t('settings.mcp.status.unknown')
    ): string => {
        const message = error instanceof Error ? error.message : String(error);
        return message && message !== '[object Object]' ? message : fallback;
    };

    /**
     * 只在用户进入当前分区时初始化 MCP 状态仓库，避免设置页初次打开就提前刷新状态和订阅事件。
     */
    const ensureStoreInitialized = async () => {
        if (mcpStore.initialized) {
            return;
        }

        try {
            await mcpStore.initialize();
        } catch (error) {
            log.error('[McpToolsView] Failed to initialize MCP store:', error);
            alertMessage.value?.error(
                getErrorMessage(error, t('settings.mcp.messages.loadFailed')),
                6000
            );
        }
    };

    const { open: openServerMenu } = useContextMenu<number>(
        () => [{ key: 'delete', label: t('common.delete'), icon: 'trash', danger: true }],
        (key, serverId) => {
            if (key === 'delete') {
                handleDeleteServer(serverId);
            }
        }
    );

    // 监听服务器状态变化，在连接或断开完成后更新数据库并解锁界面。
    //
    // 状态转换：
    // - `connecting` -> `connected`：连接成功，在数据库中启用服务器。
    // - `connecting` -> `error`：连接失败，不修改数据库，保持当前持久化状态。
    // - `connected` / `connecting` -> `disconnected`：断开成功，在数据库中禁用服务器。
    watch(
        () => Array.from(togglingServers.value).map((id) => getServerStatus(id)),
        async (newStatuses, oldStatuses) => {
            if (!oldStatuses) return;

            const serverIds = Array.from(togglingServers.value);
            for (let index = 0; index < serverIds.length; index++) {
                const serverId = serverIds[index]!;
                const oldStatus = oldStatuses[index];
                const newStatus = newStatuses[index];

                let shouldUnlock = false;
                let shouldUpdateDb = false;
                let newEnabledValue: 0 | 1 | null = null;

                // 连接成功：在数据库中启用服务器
                if (oldStatus === 'connecting' && newStatus === 'connected') {
                    shouldUnlock = true;
                    shouldUpdateDb = true;
                    newEnabledValue = 1;
                }
                // 连接失败：不修改启用状态（保留用户意图）
                else if (oldStatus === 'connecting' && newStatus === 'error') {
                    shouldUnlock = true;
                    shouldUpdateDb = false;
                }
                // 断开成功：在数据库中禁用服务器
                else if (
                    (oldStatus === 'connected' || oldStatus === 'connecting') &&
                    newStatus === 'disconnected'
                ) {
                    shouldUnlock = true;
                    shouldUpdateDb = true;
                    newEnabledValue = 0;
                }

                if (shouldUnlock) {
                    togglingServers.value.delete(serverId);

                    // 用新的启用状态更新数据库
                    if (shouldUpdateDb && newEnabledValue !== null) {
                        try {
                            await updateMcpServer(serverId, {
                                enabled: newEnabledValue,
                            });

                            // 刷新界面，确保数据库中的最新状态立即生效。
                            await serverListRef.value?.loadServers();
                            if (selectedServer.value?.id === serverId) {
                                selectedServer.value = mcpStore.serverById(serverId) ?? null;
                            }
                        } catch (error) {
                            log.error('Failed to update server enabled status:', error);
                        }
                    }
                }
            }
        }
    );

    const handleServerSelect = (server: McpServerEntity | null) => {
        selectedServer.value = server;
        activeTab.value = 'config';
    };

    const handleAddServer = () => {
        serverListRef.value?.addNewServer();
    };

    const handleServerUpdated = async (wasNewServer: boolean) => {
        await serverListRef.value?.loadServers();

        if (wasNewServer) {
            serverListRef.value?.handleServerSaved();

            // 自动连接新创建的服务器（默认 `enabled: 1`），这样保存后即可立刻使用，无需再手动连接。
            const servers = mcpStore.servers;
            const newServer = servers[servers.length - 1];
            if (newServer) {
                try {
                    // 先把持久化状态写成启用，再发起真实连接，避免界面与数据库状态短暂不一致。
                    await updateMcpServer(newServer.id, { enabled: 1 });
                    await serverListRef.value?.loadServers();

                    // 数据库状态落稳后再发起连接。
                    togglingServers.value.add(newServer.id);
                    await mcp.connectServer(newServer.id);
                } catch (error) {
                    log.error('Failed to auto-connect new server:', error);
                    alertMessage.value?.error(
                        t('settings.mcp.messages.autoConnectFailed', {
                            error: getErrorMessage(error),
                        }),
                        6000
                    );
                    togglingServers.value.delete(newServer.id);
                }
            }
        } else {
            alertMessage.value?.success(t('settings.mcp.messages.configUpdated'), 3000);
        }
    };

    const handleServerCancelled = () => {
        serverListRef.value?.handleServerCancelled();
    };

    const handleServerDeleted = () => {
        selectedServer.value = null;
        alertMessage.value?.success(t('settings.mcp.messages.serverDeleted'), 3000);
        serverListRef.value?.loadServers();
    };

    const handleShowAlert = (message: string, type: 'error' | 'success') => {
        if (type === 'error') {
            alertMessage.value?.error(message, 6000);
        } else {
            alertMessage.value?.success(message, 3000);
        }
    };

    const handleToggleEnabled = async (serverId: number) => {
        // `togglingServers` 集合充当互斥锁，避免双击导致同一服务器并发执行多个连接或断开操作。
        if (togglingServers.value.has(serverId)) {
            return;
        }

        try {
            const server = mcpStore.serverById(serverId);
            if (!server) return;

            const currentStatus = getServerStatus(serverId);
            const willEnable = !server.enabled;

            // 先占住切换锁，再决定是连接还是断开。
            togglingServers.value.add(serverId);

            if (willEnable) {
                // 启用服务器时只发起连接，数据库状态统一在状态监听里回写。
                try {
                    await mcp.connectServer(server.id);
                } catch (error) {
                    log.error('Failed to connect server:', error);
                    alertMessage.value?.error(
                        t('settings.mcp.messages.connectFailed', {
                            error: getErrorMessage(error),
                        }),
                        6000
                    );
                    togglingServers.value.delete(serverId);
                }
            } else {
                // 禁用服务器时，若仍处于活动态，则先走断开流程。
                if (currentStatus === 'connected' || currentStatus === 'connecting') {
                    try {
                        await mcp.disconnectServer(serverId);
                    } catch (error) {
                        log.error('Failed to disconnect server:', error);
                        alertMessage.value?.error(
                            t('settings.mcp.messages.disconnectFailed'),
                            3000
                        );
                        togglingServers.value.delete(serverId);
                    }
                } else {
                    // 已经是非活动态时，无需再调用断开，直接回写数据库即可。
                    try {
                        await updateMcpServer(serverId, {
                            enabled: 0,
                        });

                        await serverListRef.value?.loadServers();
                        if (selectedServer.value?.id === serverId) {
                            selectedServer.value = mcpStore.serverById(serverId) ?? null;
                        }
                    } catch (error) {
                        log.error('Failed to update server:', error);
                        alertMessage.value?.error(
                            t('settings.mcp.messages.updateStatusFailed'),
                            3000
                        );
                    }
                    togglingServers.value.delete(serverId);
                }
            }
        } catch (error) {
            log.error('Failed to toggle server:', error);
            alertMessage.value?.error(t('settings.mcp.messages.toggleStatusFailed'), 3000);
            togglingServers.value.delete(serverId);
        }
    };

    /**
     * 等待服务器进入 `disconnected` 或 `error` 状态。
     *
     * 删除服务器前必须先确认连接已经彻底结束，否则可能留下孤立连接或触发竞态。
     */
    const waitForServerDisconnect = (serverId: number, timeoutMs = 5000): Promise<void> => {
        return new Promise((resolve, reject) => {
            const currentStatus = getServerStatus(serverId);
            // 快速路径：当前已经处于终态，无需额外等待。
            if (currentStatus === 'disconnected' || currentStatus === 'error') {
                resolve();
                return;
            }

            const cleanup = () => {
                clearTimeout(timeoutId);
                unwatch();
                activeCleanups.delete(cleanup);
            };

            const timeoutId = setTimeout(() => {
                cleanup();
                reject(new Error(t('settings.mcp.messages.disconnectTimeout')));
            }, timeoutMs);

            const unwatch = watch(
                () => getServerStatus(serverId),
                (newStatus) => {
                    if (newStatus === 'disconnected' || newStatus === 'error') {
                        cleanup();
                        resolve();
                    }
                }
            );

            activeCleanups.add(cleanup);
        });
    };

    const handleDeleteServer = async (serverId: number) => {
        try {
            const currentStatus = getServerStatus(serverId);
            // 删除前先确保服务器已经断开，避免清理记录后底层连接仍然存活。
            if (currentStatus === 'connected' || currentStatus === 'connecting') {
                await mcp.disconnectServer(serverId);
                await waitForServerDisconnect(serverId);
            }

            await deleteMcpServer(serverId);

            // 删除当前选中的服务器后，要同步清空右侧详情状态。
            if (selectedServer.value?.id === serverId) {
                selectedServer.value = null;
            }

            alertMessage.value?.success(t('settings.mcp.messages.serverDeleted'), 3000);
            await mcpStore.loadServers();
            serverListRef.value?.loadServers();
        } catch (error) {
            log.error('Failed to delete server:', error);
            alertMessage.value?.error(t('settings.mcp.messages.deleteFailed'), 3000);
        }
    };

    const handleServerContextMenu = (serverId: number, event: MouseEvent) => {
        openServerMenu(event, serverId);
    };

    onMounted(() => {
        ensureStoreInitialized();
    });
</script>

<template>
    <AlertMessage ref="alertMessage" />

    <div class="flex h-full bg-settings-surface">
        <!-- 左侧面板：服务器列表 -->
        <!-- 保留列表实例，让空状态按钮复用现有的新建流程。 -->
        <div
            v-show="showServerPanel"
            class="settings-side-panel"
            :style="panelStyle"
            data-settings-secondary-panel="true"
            data-testid="settings-mcp-tools-panel"
        >
            <McpServerList
                ref="serverListRef"
                :selected-server="selectedServer"
                :toggling-servers="togglingServers"
                @select="handleServerSelect"
                @toggle-enabled="handleToggleEnabled"
                @delete="handleDeleteServer"
                @context-menu="handleServerContextMenu"
            />

            <div class="settings-side-panel-footer">
                <Button variant="strong" class="w-full" @click="handleAddServer">
                    {{ t('settings.mcp.servers.add') }}
                </Button>
            </div>

            <Tooltip as-child :text="t('settings.mcp.resizeServerList')">
                <div
                    data-testid="settings-mcp-tools-panel-resizer"
                    role="separator"
                    aria-orientation="vertical"
                    :aria-valuemin="panelMinWidth"
                    :aria-valuemax="panelMaxWidth"
                    :aria-valuenow="panelWidth"
                    tabindex="0"
                    class="settings-side-panel-resizer"
                    @keydown="handleResizeKeyDown"
                    @pointerdown="handleResizePointerDown"
                />
            </Tooltip>
        </div>

        <!-- 右侧面板：服务器详情 -->
        <div class="flex min-w-0 flex-1 flex-col overflow-hidden">
            <div v-if="!selectedServer" class="flex h-full items-center justify-center">
                <EmptyState
                    :title="
                        mcpStore.servers.length === 0
                            ? t('settings.mcp.servers.empty')
                            : t('settings.mcp.servers.selectPrompt')
                    "
                    :description="
                        mcpStore.servers.length === 0
                            ? t('settings.mcp.servers.addHint')
                            : undefined
                    "
                    icon="mcp"
                    class="max-w-md"
                >
                    <template v-if="mcpStore.servers.length === 0" #actions>
                        <Button variant="strong" @click="handleAddServer">
                            {{ t('settings.mcp.servers.addButton') }}
                        </Button>
                    </template>
                </EmptyState>
            </div>

            <template v-else>
                <SectionTabs v-model="activeTab" :tabs="tabs" />

                <!-- 标签页内容 -->
                <div
                    ref="tabContentRef"
                    class="settings-scrollbar settings-scroll-fade flex-1 overflow-y-auto"
                    :style="scrollFadeStyle"
                >
                    <McpServerConfig
                        v-if="activeTab === 'config'"
                        :server="selectedServer"
                        @updated="handleServerUpdated"
                        @deleted="handleServerDeleted"
                        @cancelled="handleServerCancelled"
                        @show-alert="handleShowAlert"
                    />
                    <McpToolList v-if="activeTab === 'tools'" :server="selectedServer" />
                    <McpToolLogViewer v-if="activeTab === 'logs'" :server="selectedServer" />
                </div>
            </template>
        </div>
    </div>
</template>
