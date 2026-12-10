<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import type { McpServerEntity } from '@/app/api/tools/mcpAdministration';
    import { useMcpAdministrationApi } from '@/app/api/tools/mcpAdministration';

    import ToolLogList from '../../common/ToolLogList.vue';
    import { useToolLogQuery } from '../../common/useToolLogQuery';

    const props = defineProps<{
        server: McpServerEntity;
    }>();

    const { findMcpToolLogById, findMcpToolLogSummariesByServerId } = useMcpAdministrationApi();
    const {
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
        loadMore,
        toggleExpand,
    } = useToolLogQuery({
        sourceKey: () => props.server.id,
        pageSize: 100,
        logTag: 'McpToolLogViewer',
        fetchSummaries: (options) => findMcpToolLogSummariesByServerId(props.server.id, options),
        fetchDetail: (logId) => findMcpToolLogById(logId),
    });
</script>

<template>
    <ToolLogList
        v-model:status="filterStatus"
        v-model:query="searchQuery"
        :logs="filteredLogs"
        :details="details"
        :loading="loading"
        :loading-more="loadingMore"
        :has-more="hasMore"
        :has-active-filters="hasActiveFilters"
        :expanded-logs="expandedLogs"
        :added-ids="addedIds"
        @toggle="toggleExpand"
        @load-more="loadMore"
        @reset-filters="resetFilters"
    />
</template>
