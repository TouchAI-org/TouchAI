<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import { useToolsAdministrationApi } from '@/app/api/tools/administration';

    import ToolLogList from '../../common/ToolLogList.vue';
    import { useToolLogQuery } from '../../common/useToolLogQuery';
    import { type BuiltInToolEntity, getBuiltInToolDisplayName } from '../types';

    const props = defineProps<{
        tool: BuiltInToolEntity;
    }>();

    const queries = useToolsAdministrationApi();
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
        sourceKey: () => props.tool.tool_id,
        pageSize: 50,
        logTag: 'BuiltInToolLogViewer',
        fetchSummaries: (options) =>
            queries.findBuiltInToolLogSummariesByToolId(props.tool.tool_id, options),
        fetchDetail: (logId) => queries.findBuiltInToolLogById(logId),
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
        approvals
        :is-bash="props.tool.tool_id === 'bash'"
        :resolve-name="() => getBuiltInToolDisplayName(props.tool)"
        @toggle="toggleExpand"
        @load-more="loadMore"
        @reset-filters="resetFilters"
    />
</template>
