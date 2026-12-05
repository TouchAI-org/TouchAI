<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import EmptyState from '@components/EmptyState.vue';
    import { Button } from '@components/ui/button';
    import { useItemMotion } from '@composables/useContentMotion';
    import { useListFilter } from '@composables/useListFilter';
    import { nextTick, onMounted, ref, watch } from 'vue';

    import { log as appLog } from '@/app/api/diagnostics';
    import { useToolsAdministrationApi } from '@/app/api/tools/administration';
    import { t } from '@/i18n';

    import ToolLogEntry from '../../common/ToolLogEntry.vue';
    import ToolLogFilters from '../../common/ToolLogFilters.vue';
    import {
        type BuiltInToolEntity,
        type BuiltInToolLogEntity,
        type BuiltInToolLogSummary,
        getBuiltInToolDisplayName,
    } from '../types';

    interface Props {
        tool: BuiltInToolEntity;
    }

    const props = defineProps<Props>();
    const queries = useToolsAdministrationApi();
    const vItemMotion = useItemMotion();
    const addedIds = ref(new Set<number>());

    // 列表只拿摘要；完整 input/output 在展开时按 id 拉取。
    const logs = ref<BuiltInToolLogSummary[]>([]);
    const details = ref<Record<number, BuiltInToolLogEntity>>({});
    const loading = ref(true);
    const loadingMore = ref(false);
    const hasMore = ref(false);
    const expandedLogs = ref<Set<number>>(new Set());
    const PAGE_SIZE = 50;

    const {
        filterStatus,
        searchQuery,
        hasActiveFilters,
        resetFilters,
        filteredItems: filteredLogs,
    } = useListFilter({
        items: logs,
        getStatus: (log) => log.status,
        getSearchableText: (log) => [log.tool_name, log.input_preview],
    });

    async function loadLogs() {
        loading.value = true;
        try {
            logs.value = await queries.findBuiltInToolLogSummariesByToolId(props.tool.tool_id, {
                limit: PAGE_SIZE,
            });
            hasMore.value = logs.value.length === PAGE_SIZE;
        } catch (error) {
            appLog.error('[BuiltInToolLogViewer] Failed to load logs:', error);
            logs.value = [];
            hasMore.value = false;
        } finally {
            loading.value = false;
        }
    }

    async function loadMore() {
        loadingMore.value = true;
        try {
            const moreLogs = await queries.findBuiltInToolLogSummariesByToolId(props.tool.tool_id, {
                limit: PAGE_SIZE,
                offset: logs.value.length,
            });
            addedIds.value = new Set(moreLogs.map((log) => log.id));
            logs.value.push(...moreLogs);
            await nextTick();
            addedIds.value = new Set();
            hasMore.value = moreLogs.length === PAGE_SIZE;
        } catch (error) {
            appLog.error('[BuiltInToolLogViewer] Failed to load more logs:', error);
        } finally {
            loadingMore.value = false;
        }
    }

    async function ensureDetail(logId: number) {
        if (details.value[logId]) {
            return;
        }

        try {
            const detail = await queries.findBuiltInToolLogById(logId);
            if (detail) {
                details.value = { ...details.value, [logId]: detail };
            }
        } catch (error) {
            appLog.error('[BuiltInToolLogViewer] Failed to load log detail:', error);
        }
    }

    function toggleExpand(logId: number) {
        if (expandedLogs.value.has(logId)) {
            expandedLogs.value.delete(logId);
            return;
        }

        expandedLogs.value.add(logId);
        void ensureDetail(logId);
    }

    onMounted(() => {
        void loadLogs();
    });

    watch(
        () => props.tool.tool_id,
        () => {
            filterStatus.value = 'all';
            searchQuery.value = '';
            expandedLogs.value = new Set();
            void loadLogs();
        }
    );
</script>

<template>
    <div class="settings-page-wide">
        <div>
            <ToolLogFilters v-model:status="filterStatus" v-model:query="searchQuery" approvals />

            <div v-if="loading" class="space-y-2">
                <div
                    v-for="i in 5"
                    :key="i"
                    class="h-16 animate-pulse rounded-card bg-surface-sunken"
                />
            </div>

            <div v-else-if="filteredLogs.length === 0">
                <EmptyState
                    :title="hasActiveFilters ? t('toolLog.noMatches') : t('toolLog.empty')"
                    :description="
                        hasActiveFilters
                            ? t('common.noResultsDescription')
                            : t('toolLog.emptyDescription')
                    "
                    icon="document-text"
                >
                    <template v-if="hasActiveFilters" #actions>
                        <Button variant="outline-neutral" @click="resetFilters">
                            {{ t('common.clearFilters') }}
                        </Button>
                    </template>
                </EmptyState>
            </div>

            <div v-else class="space-y-2">
                <ToolLogEntry
                    v-for="log in filteredLogs"
                    :key="log.id"
                    v-item-motion="addedIds.has(log.id) ? log.id : null"
                    :name="getBuiltInToolDisplayName(props.tool)"
                    :status="log.status"
                    :created-at="log.created_at"
                    :duration-ms="log.duration_ms"
                    :input="details[log.id]?.input ?? log.input_preview ?? ''"
                    :output="details[log.id]?.output ?? null"
                    :error="details[log.id]?.error_message ?? null"
                    :is-bash="props.tool.tool_id === 'bash'"
                    :expanded="expandedLogs.has(log.id)"
                    @toggle="toggleExpand(log.id)"
                />

                <div v-if="hasMore" class="pt-2 text-center">
                    <Button variant="outline-neutral" :disabled="loadingMore" @click="loadMore">
                        {{ loadingMore ? t('common.loading') : t('common.loadMore') }}
                    </Button>
                </div>
            </div>
        </div>
    </div>
</template>
