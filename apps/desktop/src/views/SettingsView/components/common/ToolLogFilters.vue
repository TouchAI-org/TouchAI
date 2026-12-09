<script setup lang="ts">
    import CustomSelect from '@components/CustomSelect.vue';
    import { SearchField } from '@components/ui/search-field';
    import { computed } from 'vue';

    import { t } from '@/i18n';

    import { getToolLogStatusText } from './toolLogStatus';

    const props = defineProps<{ status: string; query: string; approvals?: boolean }>();
    const emit = defineEmits<{
        'update:status': [value: string];
        'update:query': [value: string];
    }>();
    const options = computed(() => [
        { value: 'all', label: t('toolLog.allStatuses') },
        ...[
            'success',
            'error',
            'timeout',
            'pending',
            ...(props.approvals ? ['awaiting_approval', 'approved', 'rejected', 'cancelled'] : []),
        ].map((value) => ({ value, label: getToolLogStatusText(value) })),
    ]);
</script>

<template>
    <div class="mb-4 flex min-w-0 items-center gap-3" data-testid="tool-log-filters">
        <SearchField
            :model-value="query"
            variant="filled"
            class="h-9 min-w-0 flex-1"
            :placeholder="t('toolLog.searchPlaceholder')"
            :aria-label="t('toolLog.searchPlaceholder')"
            @update:model-value="emit('update:query', $event)"
        />
        <div class="w-32 shrink-0">
            <CustomSelect
                :model-value="status"
                :options="options"
                :aria-label="t('toolLog.filterStatus')"
                @update:model-value="emit('update:status', $event)"
            />
        </div>
    </div>
</template>
