<script setup lang="ts">
    import EmptyState from '@components/EmptyState.vue';
    import { Button } from '@components/ui/button';

    import type {
        StorageCategory,
        StorageCategoryPart,
        StorageItemPeriod,
        StorageItemsPage,
        StorageItemsQuery,
    } from '@/app/api/settings/storage';
    import { t } from '@/i18n';

    import StorageItemPicker from './StorageItemPicker.vue';
    import type { ItemSelection } from './storageItemSelection';
    import type { CleanupRange } from './storageRange';
    import StorageRangeOptions from './StorageRangeOptions.vue';

    const props = defineProps<{
        category: StorageCategory;
        part: StorageCategoryPart;
        partLabel: string;
        selected: boolean;
        period?: StorageItemPeriod;
        range: CleanupRange;
        rangeOptions: string[];
        rangeStatus?: 'loading' | 'failed';
        invalid: boolean;
        value: ItemSelection;
        formatBytes: (bytes: number) => string;
        consequence?: string;
        disabled: boolean;
        suspended: boolean;
        loadItems: (query: StorageItemsQuery) => Promise<StorageItemsPage>;
    }>();
    const emit = defineEmits<{
        change: [selection: ItemSelection];
        blocked: [part: StorageCategoryPart, value: boolean];
        rangeChange: [range: CleanupRange];
        retry: [];
    }>();

    function onBlocked(part: StorageCategoryPart, value: boolean) {
        emit('blocked', part, value);
    }
</script>

<template>
    <StorageItemPicker
        :category="props.category"
        :part="props.part"
        :period="props.period"
        :value="props.value"
        :format-bytes="props.formatBytes"
        :consequence="props.selected ? props.consequence : undefined"
        :disabled="props.disabled"
        :suspended="props.suspended"
        :load-items="props.loadItems"
        @change="emit('change', $event)"
        @blocked="onBlocked"
    >
        <template #controls>
            <StorageRangeOptions
                v-if="props.selected"
                class="w-60 shrink-0"
                :value="props.range"
                :options="props.rangeOptions"
                :name="props.part"
                :label="props.partLabel"
                :disabled="props.disabled"
                :invalid="props.invalid"
                @change="emit('rangeChange', $event)"
            />
        </template>
        <template #status>
            <template v-if="props.selected">
                <EmptyState
                    v-if="props.rangeStatus === 'failed'"
                    :title="t('settings.storage.items.loadFailed')"
                    size="compact"
                >
                    <template #actions>
                        <Button
                            variant="outline-neutral"
                            :data-testid="`storage-range-${props.part}-retry`"
                            @click="emit('retry')"
                        >
                            {{ t('common.retry') }}
                        </Button>
                    </template>
                </EmptyState>
                <p
                    v-else-if="props.rangeStatus === 'loading'"
                    role="status"
                    class="text-caption text-muted-foreground"
                >
                    {{ t('settings.storage.scanning') }}
                </p>
            </template>
        </template>
    </StorageItemPicker>
</template>
