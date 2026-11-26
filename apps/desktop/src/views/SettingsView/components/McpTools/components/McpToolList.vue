<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import EmptyState from '@components/EmptyState.vue';
    import MotionCollapse from '@components/MotionCollapse.vue';
    import { Button } from '@components/ui/button';
    import { Input } from '@components/ui/input';
    import { Switch } from '@components/ui/switch';
    import { useListFilter } from '@composables/useListFilter';
    import { computed, onMounted, ref } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import type { McpServerEntity, McpToolEntity } from '@/app/api/tools/mcpAdministration';
    import { useMcpAdministrationApi } from '@/app/api/tools/mcpAdministration';
    import { t } from '@/i18n';
    import { useMcpAdministrationStore as useMcpStore } from '@/stores/mcpAdministration';
    import {
        type McpToolProperty,
        type McpToolSchema,
        parseMcpToolSchemaJson,
    } from '@/utils/mcpSchemas';
    interface Props {
        server: McpServerEntity;
    }

    const props = defineProps<Props>();
    const { updateMcpTool } = useMcpAdministrationApi();

    const mcpStore = useMcpStore();
    const loading = ref(true);
    const expandedTools = ref<Set<number>>(new Set());

    const tools = computed(() => mcpStore.getServerTools(props.server.id));

    const {
        filterStatus,
        searchQuery,
        hasActiveFilters,
        resetFilters,
        filteredItems: filteredTools,
    } = useListFilter({
        items: tools,
        getStatus: (tool) => !!tool.enabled,
        getSearchableText: (tool) => [tool.name, tool.description],
    });

    const loadTools = async () => {
        try {
            loading.value = true;
            await mcpStore.loadServerTools(props.server.id);
        } catch (error) {
            log.error('Failed to load tools:', error);
        } finally {
            loading.value = false;
        }
    };

    const toggleExpand = (toolId: number) => {
        if (expandedTools.value.has(toolId)) {
            expandedTools.value.delete(toolId);
        } else {
            expandedTools.value.add(toolId);
        }
    };

    const toggleEnabled = async (tool: McpToolEntity) => {
        try {
            await updateMcpTool(tool.id, {
                enabled: tool.enabled ? 0 : 1,
            });
            // 通过 store 重新加载数据，而不是直接修改对象
            await mcpStore.loadServerTools(props.server.id);
        } catch (error) {
            log.error('Failed to toggle tool:', error);
        }
    };

    // 缓存每个工具的 schema 解析结果，避免模板中重复 JSON.parse
    const parsedSchemas = computed(() => {
        const map = new Map<number, McpToolSchema>();
        for (const tool of tools.value) {
            map.set(tool.id, parseMcpToolSchemaJson(tool.input_schema));
        }
        return map;
    });

    const getToolSchema = (toolId: number): McpToolSchema => {
        return parsedSchemas.value.get(toolId) ?? parseMcpToolSchemaJson();
    };

    const getSchemaProperties = (schema: McpToolSchema): Record<string, McpToolProperty> | null => {
        return Object.keys(schema.properties).length > 0 ? schema.properties : null;
    };

    const getPropertyType = (prop: McpToolProperty | null): string => {
        if (!prop) return 'any';
        if (prop.type) {
            if (Array.isArray(prop.type)) {
                return prop.type.join(' | ');
            }
            return prop.type;
        }
        if (prop.enum) return 'enum';
        return 'any';
    };

    const isRequired = (schema: McpToolSchema, propName: string): boolean => {
        return schema.required?.includes(propName) ?? false;
    };

    onMounted(() => {
        loadTools();
    });
</script>

<template>
    <div class="settings-page-wide">
        <div>
            <!-- 筛选和搜索栏 -->
            <div class="mb-4 flex items-center justify-between gap-4">
                <!-- 筛选标签 -->
                <div class="flex gap-2">
                    <button
                        :class="[
                            'rounded-control px-3 py-1.5 text-sm transition-colors',
                            filterStatus === 'all'
                                ? 'bg-surface-selected text-text-heading'
                                : 'bg-transparent text-text-secondary hover:bg-surface-hover',
                        ]"
                        @click="filterStatus = 'all'"
                    >
                        {{ t('common.all') }}
                    </button>
                    <button
                        :class="[
                            'rounded-control px-3 py-1.5 text-sm transition-colors',
                            filterStatus === 'enabled'
                                ? 'bg-surface-selected text-text-heading'
                                : 'bg-transparent text-text-secondary hover:bg-surface-hover',
                        ]"
                        @click="filterStatus = 'enabled'"
                    >
                        {{ t('common.enabled') }}
                    </button>
                    <button
                        :class="[
                            'rounded-control px-3 py-1.5 text-sm transition-colors',
                            filterStatus === 'disabled'
                                ? 'bg-surface-selected text-text-heading'
                                : 'bg-transparent text-text-secondary hover:bg-surface-hover',
                        ]"
                        @click="filterStatus = 'disabled'"
                    >
                        {{ t('common.disabled') }}
                    </button>
                </div>

                <!-- 搜索框 -->
                <div class="relative w-64">
                    <Input
                        v-model="searchQuery"
                        variant="filled"
                        type="text"
                        :placeholder="t('settings.mcp.tools.searchPlaceholder')"
                        class="w-full py-1.5 pr-3 pl-9"
                    />
                    <AppIcon
                        name="search"
                        class="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-text-tertiary"
                    />
                </div>
            </div>

            <div v-if="loading" class="space-y-3">
                <div
                    v-for="i in 3"
                    :key="i"
                    class="h-24 animate-pulse rounded-lg bg-surface-sunken"
                />
            </div>

            <div v-else-if="filteredTools.length === 0">
                <EmptyState
                    :title="
                        hasActiveFilters
                            ? t('settings.mcp.tools.noMatches')
                            : t('settings.mcp.tools.empty')
                    "
                    :description="
                        hasActiveFilters
                            ? t('common.noResultsDescription')
                            : t('settings.mcp.tools.discoverAfterConnect')
                    "
                    icon="mcp"
                >
                    <template v-if="hasActiveFilters" #actions>
                        <Button variant="outline-neutral" @click="resetFilters">
                            {{ t('common.clearFilters') }}
                        </Button>
                    </template>
                </EmptyState>
            </div>

            <div v-else class="space-y-3">
                <div
                    v-for="tool in filteredTools"
                    :key="tool.id"
                    class="overflow-hidden rounded-card border border-border bg-surface-raised"
                >
                    <button
                        class="w-full p-4 text-left transition-colors hover:bg-surface-hover"
                        :aria-expanded="expandedTools.has(tool.id)"
                        @click="toggleExpand(tool.id)"
                    >
                        <div class="flex items-start justify-between">
                            <div class="min-w-0 flex-1">
                                <div class="flex items-center gap-2">
                                    <h3
                                        class="text-reading font-medium break-words text-text-heading"
                                        data-no-i18n="true"
                                        translate="no"
                                    >
                                        {{ tool.name }}
                                    </h3>
                                    <Switch
                                        size="sm"
                                        :model-value="tool.enabled === 1"
                                        @update:model-value="toggleEnabled(tool)"
                                    />
                                </div>
                                <p
                                    v-if="tool.description"
                                    :class="[
                                        'mt-1 text-xs break-words text-text-tertiary',
                                        !expandedTools.has(tool.id) && 'line-clamp-2',
                                    ]"
                                    data-no-i18n="true"
                                    translate="no"
                                >
                                    {{ tool.description }}
                                </p>
                            </div>

                            <AppIcon
                                name="chevron-right"
                                :class="
                                    expandedTools.has(tool.id)
                                        ? 'ml-4 h-5 w-5 flex-shrink-0 rotate-90 text-text-tertiary transition-transform'
                                        : 'ml-4 h-5 w-5 flex-shrink-0 text-text-tertiary transition-transform'
                                "
                            />
                        </div>
                    </button>

                    <MotionCollapse :open="expandedTools.has(tool.id)" lazy>
                        <div class="border-t border-border bg-surface-sunken p-4">
                            <h4 class="mb-2 text-xs font-medium text-text-primary">
                                {{ t('settings.mcp.tools.inputParameters') }}
                            </h4>

                            <template v-if="getToolSchema(tool.id)">
                                <template v-if="getSchemaProperties(getToolSchema(tool.id))">
                                    <EmptyState
                                        v-if="
                                            Object.keys(
                                                getSchemaProperties(getToolSchema(tool.id))!
                                            ).length === 0
                                        "
                                        :title="t('settings.mcp.tools.noParameters')"
                                    />
                                    <div
                                        v-else
                                        class="overflow-x-auto rounded-lg border border-border bg-surface-raised"
                                    >
                                        <table class="min-w-full">
                                            <thead class="bg-surface-sunken">
                                                <tr>
                                                    <th
                                                        class="border-b border-border px-3 py-2 text-left text-xs font-medium text-text-primary"
                                                    >
                                                        {{ t('settings.mcp.tools.parameterName') }}
                                                    </th>
                                                    <th
                                                        class="border-b border-border px-3 py-2 text-left text-xs font-medium text-text-primary"
                                                    >
                                                        {{ t('common.type') }}
                                                    </th>
                                                    <th
                                                        class="border-b border-border px-3 py-2 text-left text-xs font-medium text-text-primary"
                                                    >
                                                        {{ t('settings.mcp.tools.required') }}
                                                    </th>
                                                    <th
                                                        class="border-b border-border px-3 py-2 text-left text-xs font-medium text-text-primary"
                                                    >
                                                        {{ t('common.description') }}
                                                    </th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                <tr
                                                    v-for="(prop, propName) in getSchemaProperties(
                                                        getToolSchema(tool.id)
                                                    )"
                                                    :key="propName"
                                                    class="border-b border-hairline last:border-0"
                                                >
                                                    <td
                                                        class="px-3 py-2 font-mono text-xs break-all text-text-heading"
                                                        data-no-i18n="true"
                                                        translate="no"
                                                    >
                                                        {{ propName }}
                                                    </td>
                                                    <td
                                                        class="px-3 py-2 font-mono text-xs break-all text-text-secondary"
                                                        data-no-i18n="true"
                                                        translate="no"
                                                    >
                                                        {{ getPropertyType(prop) }}
                                                    </td>
                                                    <td class="px-3 py-2 text-xs">
                                                        <span
                                                            v-if="
                                                                isRequired(
                                                                    getToolSchema(tool.id),
                                                                    String(propName)
                                                                )
                                                            "
                                                            class="rounded bg-status-danger-surface px-1.5 py-0.5 text-status-danger"
                                                        >
                                                            {{ t('common.yes') }}
                                                        </span>
                                                        <span v-else class="text-text-tertiary">
                                                            {{ t('common.no') }}
                                                        </span>
                                                    </td>
                                                    <td
                                                        class="px-3 py-2 text-xs break-words text-text-secondary"
                                                        data-no-i18n="true"
                                                        translate="no"
                                                    >
                                                        {{ prop.description || '-' }}
                                                    </td>
                                                </tr>
                                            </tbody>
                                        </table>
                                    </div>
                                </template>
                                <pre
                                    v-else
                                    class="overflow-x-auto rounded-lg bg-surface-raised p-3 font-mono text-xs text-text-heading"
                                    >{{ JSON.stringify(getToolSchema(tool.id), null, 2) }}</pre
                                >
                            </template>
                            <pre
                                v-else
                                class="overflow-x-auto rounded-lg bg-surface-raised p-3 font-mono text-xs text-text-heading"
                                >{{ tool.input_schema }}</pre
                            >
                        </div>
                    </MotionCollapse>
                </div>
            </div>
        </div>
    </div>
</template>
