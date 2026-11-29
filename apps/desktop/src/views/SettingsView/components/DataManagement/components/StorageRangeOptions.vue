<script setup lang="ts">
    import { DateRangePicker } from '@components/ui/date-range-picker';
    import { CalendarDate, parseDate } from '@internationalized/date';
    import type { DateRange } from 'reka-ui';
    import { computed } from 'vue';

    import { getLocale, t } from '@/i18n';

    import type { CleanupRange } from './storageRange';

    const props = defineProps<{
        value: CleanupRange;
        name: string;
        label: string;
        disabled: boolean;
        invalid: boolean;
        options: string[];
    }>();
    const emit = defineEmits<{ change: [value: CleanupRange] }>();
    const minimum = new CalendarDate(1970, 1, 1);
    const maximum = new CalendarDate(9999, 12, 31);
    const dates = computed<DateRange | undefined>(() => {
        if (props.value.value !== 'custom' || props.invalid) return undefined;
        return { start: parseDate(props.value.start), end: parseDate(props.value.end) };
    });
    const presets = computed(() =>
        props.options
            .filter((option) => option !== 'custom')
            .map((option) => ({
                value: option,
                label:
                    option === 'all'
                        ? t('settings.storage.range.all')
                        : t('settings.storage.range.older', { days: option }),
                shortLabel:
                    option === 'all'
                        ? t('settings.storage.range.all')
                        : t('settings.storage.range.olderShort', { days: option }),
            }))
    );

    function chooseDates(value: DateRange) {
        if (!value.start || !value.end) return;
        emit('change', {
            value: 'custom',
            start: value.start.toString(),
            end: value.end.toString(),
        });
    }
</script>

<template>
    <DateRangePicker
        :model-value="dates"
        :preset="value.value"
        :presets="presets"
        :label="t('settings.storage.range.label', { category: label })"
        :placeholder="t('settings.storage.range.custom')"
        :previous-month-label="t('settings.storage.range.previousMonth')"
        :next-month-label="t('settings.storage.range.nextMonth')"
        :locale="getLocale()"
        :disabled="disabled"
        :min-value="minimum"
        :max-value="maximum"
        :test-id="`storage-range-${name}`"
        @update:preset="emit('change', { ...value, value: $event })"
        @update:model-value="chooseDates"
    />
</template>
