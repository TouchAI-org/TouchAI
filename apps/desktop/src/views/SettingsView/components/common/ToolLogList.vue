<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script
    setup
    lang="ts"
    generic="TSummary extends ToolLogSummaryBase, TDetail extends ToolLogDetailBase"
>
    import EmptyState from '@components/EmptyState.vue';
    import { Button } from '@components/ui/button';
    import { Skeleton } from '@components/ui/skeleton';
    import { useItemMotion } from '@composables/useContentMotion';

    import { t } from '@/i18n';

    import ToolLogEntry from './ToolLogEntry.vue';
    import ToolLogFilters from './ToolLogFilters.vue';
    import type { ToolLogDetailBase, ToolLogSummaryBase } from './useToolLogQuery';

    const statusModel = defineModel<string>('status', { required: true });
    const queryModel = defineModel<string>('query', { required: true });

    const props = withDefaults(
        defineProps<{
            logs: TSummary[];
            details: Record<number, TDetail>;
            loading: boolean;
            loadingMore: boolean;
            hasMore: boolean;
            hasActiveFilters: boolean;
            expandedLogs: Set<number>;
            addedIds: Set<number>;
            approvals?: boolean;
            isBash?: boolean;
            resolveName?: (entry: TSummary) => string;
        }>(),
        {
            approvals: false,
            isBash: false,
            resolveName: undefined,
        }
    );

    const emit = defineEmits<{
        toggle: [logId: number];
        loadMore: [];
        resetFilters: [];
    }>();

    const vItemMotion = useItemMotion();
</script>

<template>
    <div class="settings-page-wide">
        <div>
            <ToolLogFilters
                v-model:status="statusModel"
                v-model:query="queryModel"
                :approvals="approvals"
            />

            <div v-if="loading" class="space-y-2">
                <Skeleton v-for="i in 5" :key="i" shape="card" class="h-16" />
            </div>

            <div v-else-if="logs.length === 0">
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
                        <Button variant="outline" @click="emit('resetFilters')">
                            {{ t('common.clearFilters') }}
                        </Button>
                    </template>
                </EmptyState>
            </div>

            <div v-else class="space-y-2">
                <ToolLogEntry
                    v-for="entry in logs"
                    :key="entry.id"
                    v-item-motion="addedIds.has(entry.id) ? entry.id : null"
                    :name="props.resolveName ? props.resolveName(entry) : entry.tool_name"
                    :status="entry.status"
                    :created-at="entry.created_at"
                    :duration-ms="entry.duration_ms"
                    :input="details[entry.id]?.input ?? entry.input_preview ?? ''"
                    :output="details[entry.id]?.output ?? null"
                    :error="details[entry.id]?.error_message ?? null"
                    :is-bash="isBash"
                    :expanded="expandedLogs.has(entry.id)"
                    @toggle="emit('toggle', entry.id)"
                />

                <div v-if="hasMore" class="pt-2 text-center">
                    <Button variant="outline" :loading="loadingMore" @click="emit('loadMore')">
                        {{ t('common.loadMore') }}
                    </Button>
                </div>
            </div>
        </div>
    </div>
</template>
