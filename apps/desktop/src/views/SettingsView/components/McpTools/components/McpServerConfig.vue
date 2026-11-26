<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import CustomSelect from '@components/CustomSelect.vue';
    import { Input } from '@components/ui/input';
    import { computed, onUnmounted, ref, watch } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import type {
        DbTransportType,
        McpServerCreateData,
        McpServerEntity,
    } from '@/app/api/tools/mcpAdministration';
    import { useMcpAdministrationApi } from '@/app/api/tools/mcpAdministration';
    import { t } from '@/i18n';
    import { useMcpAdministrationStore as useMcpStore } from '@/stores/mcpAdministration';
    import {
        parseMcpServerArgsJson,
        parseMcpServerRecordJson,
        toKeyValueEntries,
    } from '@/utils/mcpSchemas';

    import McpHttpFields from './McpHttpFields.vue';
    import McpServerHeader from './McpServerHeader.vue';
    import McpStdioFields from './McpStdioFields.vue';
    interface Props {
        server: McpServerEntity;
    }

    interface Emits {
        (e: 'updated', wasNewServer: boolean): void;
        (e: 'deleted'): void;
        (e: 'showAlert', message: string, type: 'error' | 'success'): void;
        (e: 'cancelled'): void;
    }

    const props = defineProps<Props>();
    const { createMcpServer, updateMcpServer } = useMcpAdministrationApi();
    const emit = defineEmits<Emits>();

    const isNewServer = computed(() => props.server.id === -1);
    const mcpStore = useMcpStore();

    const isSaving = ref(false);

    // 检查必填字段是否已填写
    const isRequiredFieldsFilled = computed(() => {
        if (!editableConfig.value.name.trim()) return false;

        if (editableConfig.value.transportType === 'stdio') {
            return !!editableConfig.value.command.trim();
        } else {
            return !!editableConfig.value.url.trim();
        }
    });

    // 编辑状态的配置数据
    const editableConfig = ref({
        name: props.server.name,
        transportType: props.server.transport_type as DbTransportType,
        command: props.server.command || '',
        args: [] as string[],
        env: [] as { key: string; value: string }[],
        cwd: props.server.cwd || '',
        url: props.server.url || '',
        headers: [] as { key: string; value: string }[],
        toolTimeout: props.server.tool_timeout,
    });

    const transportOptions = computed(() => [
        {
            label: 'Stdio',
            value: 'stdio' as DbTransportType,
            description: t('settings.mcp.config.stdioDescription'),
        },
        {
            label: 'SSE(Streamable HTTP)',
            value: 'sse' as DbTransportType,
            description: t('settings.mcp.config.sseDescription'),
        },
        { label: 'HTTP', value: 'http' as DbTransportType, description: 'HTTP POST' },
    ]);

    /**
     * 把数据库里的 JSON 配置统一投影到编辑态表单，避免初始化和 props 同步写成两套逻辑。
     */
    function applyServerJsonConfig(server: McpServerEntity): void {
        editableConfig.value.args = parseMcpServerArgsJson(server.args);
        editableConfig.value.env = toKeyValueEntries(parseMcpServerRecordJson(server.env));
        editableConfig.value.headers = toKeyValueEntries(parseMcpServerRecordJson(server.headers));
    }

    applyServerJsonConfig(props.server);

    // 监听 props 变化更新编辑数据
    watch(
        () => props.server,
        (newServer) => {
            editableConfig.value.name = newServer.name;
            editableConfig.value.transportType = newServer.transport_type as DbTransportType;
            editableConfig.value.command = newServer.command || '';
            editableConfig.value.cwd = newServer.cwd || '';
            editableConfig.value.url = newServer.url || '';
            editableConfig.value.toolTimeout = newServer.tool_timeout;
            applyServerJsonConfig(newServer);
        },
        { deep: true }
    );

    // 监听必填字段变化，自动保存新服务器
    let autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
    onUnmounted(() => {
        if (autoSaveTimer) clearTimeout(autoSaveTimer);
    });
    watch(
        [
            () => editableConfig.value.name,
            () => editableConfig.value.transportType,
            () => editableConfig.value.command,
            () => editableConfig.value.url,
        ],
        () => {
            // 只对新服务器自动保存
            if (!isNewServer.value) return;

            // 清除之前的定时器
            if (autoSaveTimer) {
                clearTimeout(autoSaveTimer);
            }

            // 检查必填字段是否已填写
            if (isRequiredFieldsFilled.value) {
                // 延迟 800ms 自动保存，避免用户还在输入时就保存
                autoSaveTimer = setTimeout(() => {
                    handleSave();
                }, 800);
            }
        }
    );

    const onBlur = () => {
        if (!isNewServer.value) {
            handleSave();
        }
    };

    const handleSave = async () => {
        if (isSaving.value) return;

        // 验证必填字段
        if (!editableConfig.value.name.trim()) {
            emit('showAlert', t('settings.mcp.messages.nameRequired'), 'error');
            return;
        }

        if (editableConfig.value.transportType === 'stdio') {
            if (!editableConfig.value.command.trim()) {
                emit('showAlert', t('settings.mcp.messages.commandRequired'), 'error');
                return;
            }
        } else {
            if (!editableConfig.value.url.trim()) {
                emit('showAlert', t('settings.mcp.messages.urlRequired'), 'error');
                return;
            }
        }

        const wasNewServer = isNewServer.value;
        isSaving.value = true;
        try {
            // 将参数数组转换为 JSON 字符串
            const argsJson = JSON.stringify(editableConfig.value.args.filter((arg) => arg.trim()));

            // 将环境变量数组转换为 JSON 对象字符串
            const envObj = editableConfig.value.env
                .filter((env) => env.key.trim())
                .reduce(
                    (acc, env) => {
                        acc[env.key] = env.value;
                        return acc;
                    },
                    {} as Record<string, string>
                );
            const envJson = JSON.stringify(envObj);

            // 将请求头数组转换为 JSON 对象字符串
            const headersObj = editableConfig.value.headers
                .filter((header) => header.key.trim())
                .reduce(
                    (acc, header) => {
                        acc[header.key] = header.value;
                        return acc;
                    },
                    {} as Record<string, string>
                );
            const headersJson = JSON.stringify(headersObj);

            const serverData: McpServerCreateData = {
                name: editableConfig.value.name.trim(),
                transport_type: editableConfig.value.transportType,
                command: editableConfig.value.command.trim() || null,
                args: argsJson || null,
                env: envJson || null,
                cwd: editableConfig.value.cwd.trim() || null,
                url: editableConfig.value.url.trim() || null,
                headers: headersJson || null,
                tool_timeout: editableConfig.value.toolTimeout,
            };

            if (wasNewServer) {
                // 创建新服务器 - 不包含 id 字段
                await createMcpServer(serverData);
                emit('showAlert', t('settings.mcp.messages.created'), 'success');
            } else {
                // 更新现有服务器
                await updateMcpServer(props.server.id, serverData);
            }

            await mcpStore.loadServers();
            emit('updated', wasNewServer);
        } catch (error) {
            log.error('Failed to save server config:', error);
            emit('showAlert', t('settings.mcp.messages.saveFailed'), 'error');
        } finally {
            isSaving.value = false;
        }
    };
</script>

<template>
    <div class="settings-page-wide space-y-6">
        <!-- 服务器头部 -->
        <McpServerHeader
            :server="server"
            :is-new-server="isNewServer"
            @show-alert="(message, type) => emit('showAlert', message, type)"
        />

        <!-- 配置详情 -->
        <div class="space-y-4">
            <div class="flex items-center justify-between">
                <h2 class="text-reading font-medium text-text-heading">
                    {{ t('settings.mcp.config.title') }}
                </h2>
            </div>

            <div class="settings-card">
                <div class="space-y-4">
                    <!-- 名称 -->
                    <div>
                        <label class="block text-sm font-medium text-text-primary">
                            {{ t('settings.mcp.config.name') }}
                            <span class="text-status-danger">*</span>
                        </label>
                        <Input
                            v-model="editableConfig.name"
                            variant="filled"
                            type="text"
                            class="mt-1.5 w-full"
                            :placeholder="t('settings.mcp.config.namePlaceholder')"
                            @blur="onBlur"
                        />
                    </div>

                    <!-- 传输类型 -->
                    <div>
                        <label class="block text-sm font-medium text-text-primary">
                            {{ t('settings.mcp.config.transportType') }}
                            <span class="text-status-danger">*</span>
                        </label>
                        <CustomSelect
                            v-model="editableConfig.transportType"
                            :options="transportOptions"
                            class="mt-1.5"
                            @update:model-value="onBlur"
                        />
                    </div>

                    <!-- Stdio 配置 -->
                    <McpStdioFields
                        v-if="editableConfig.transportType === 'stdio'"
                        v-model:command="editableConfig.command"
                        v-model:args="editableConfig.args"
                        v-model:cwd="editableConfig.cwd"
                        v-model:env="editableConfig.env"
                        @blur="onBlur"
                    />

                    <!-- HTTP/SSE 配置 -->
                    <McpHttpFields
                        v-else
                        v-model:url="editableConfig.url"
                        v-model:headers="editableConfig.headers"
                        @blur="onBlur"
                    />

                    <!-- 工具超时 -->
                    <div>
                        <label class="block text-sm font-medium text-text-primary">
                            {{ t('settings.mcp.config.toolTimeoutMs') }}
                        </label>
                        <Input
                            v-model.number="editableConfig.toolTimeout"
                            variant="filled"
                            type="number"
                            class="mt-1.5 w-full"
                            placeholder="30000"
                            @blur="onBlur"
                        />
                    </div>
                </div>
            </div>
        </div>
    </div>
</template>
