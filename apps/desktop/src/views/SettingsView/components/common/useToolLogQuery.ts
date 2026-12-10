// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { useListFilter } from '@composables/useListFilter';
import { nextTick, onMounted, type Ref, ref, watch } from 'vue';

import { log as appLog } from '@/app/api/diagnostics';

export interface ToolLogSummaryBase {
    id: number;
    tool_name: string;
    status: string;
    created_at: string;
    duration_ms: number | null;
    input_preview: string | null;
}

export interface ToolLogDetailBase {
    input: string | null;
    output: string | null;
    error_message: string | null;
}

export interface UseToolLogQueryOptions<
    TSummary extends ToolLogSummaryBase,
    TDetail extends ToolLogDetailBase,
> {
    sourceKey: () => string | number;
    pageSize: number;
    logTag: string;
    fetchSummaries: (options: { limit: number; offset?: number }) => Promise<TSummary[]>;
    fetchDetail: (logId: number) => Promise<TDetail | null | undefined>;
}

/**
 * Shared paginated summary + lazy detail loader for Built-In and MCP tool logs.
 */
export function useToolLogQuery<
    TSummary extends ToolLogSummaryBase,
    TDetail extends ToolLogDetailBase,
>(options: UseToolLogQueryOptions<TSummary, TDetail>) {
    const logs = ref<TSummary[]>([]) as Ref<TSummary[]>;
    const details = ref<Record<number, TDetail>>({}) as Ref<Record<number, TDetail>>;
    const loading = ref(true);
    const loadingMore = ref(false);
    const hasMore = ref(false);
    const expandedLogs = ref<Set<number>>(new Set());
    const addedIds = ref<Set<number>>(new Set());

    const {
        filterStatus,
        searchQuery,
        hasActiveFilters,
        resetFilters,
        filteredItems: filteredLogs,
    } = useListFilter({
        items: logs,
        getStatus: (entry) => entry.status,
        getSearchableText: (entry) => [entry.tool_name, entry.input_preview],
    });

    async function loadLogs() {
        loading.value = true;
        try {
            logs.value = await options.fetchSummaries({ limit: options.pageSize });
            hasMore.value = logs.value.length === options.pageSize;
        } catch (error) {
            appLog.error(`[${options.logTag}] Failed to load logs:`, error);
            logs.value = [];
            hasMore.value = false;
        } finally {
            loading.value = false;
        }
    }

    async function loadMore() {
        loadingMore.value = true;
        try {
            const moreLogs = await options.fetchSummaries({
                limit: options.pageSize,
                offset: logs.value.length,
            });
            addedIds.value = new Set(moreLogs.map((entry) => entry.id));
            logs.value.push(...moreLogs);
            await nextTick();
            addedIds.value = new Set();
            hasMore.value = moreLogs.length === options.pageSize;
        } catch (error) {
            appLog.error(`[${options.logTag}] Failed to load more logs:`, error);
        } finally {
            loadingMore.value = false;
        }
    }

    async function ensureDetail(logId: number) {
        if (details.value[logId]) {
            return;
        }

        try {
            const detail = await options.fetchDetail(logId);
            if (detail) {
                details.value = { ...details.value, [logId]: detail };
            }
        } catch (error) {
            appLog.error(`[${options.logTag}] Failed to load log detail:`, error);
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

    watch(options.sourceKey, () => {
        filterStatus.value = 'all';
        searchQuery.value = '';
        expandedLogs.value = new Set();
        details.value = {};
        void loadLogs();
    });

    return {
        logs,
        details,
        loading,
        loadingMore,
        hasMore,
        expandedLogs,
        addedIds,
        filterStatus,
        searchQuery,
        hasActiveFilters,
        resetFilters,
        filteredLogs,
        loadLogs,
        loadMore,
        toggleExpand,
    };
}
