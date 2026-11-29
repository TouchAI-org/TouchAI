<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { Button } from '@components/ui/button';
    import { Popover, PopoverContent, PopoverTrigger } from '@components/ui/popover';
    import { DateFormatter, type DateValue, getLocalTimeZone } from '@internationalized/date';
    import {
        type DateRange,
        RangeCalendarCell,
        RangeCalendarCellTrigger,
        RangeCalendarGrid,
        RangeCalendarGridBody,
        RangeCalendarGridHead,
        RangeCalendarGridRow,
        RangeCalendarHeadCell,
        RangeCalendarHeader,
        RangeCalendarHeading,
        RangeCalendarNext,
        RangeCalendarPrev,
        RangeCalendarRoot,
    } from 'reka-ui';
    import { computed, ref, shallowRef, watch } from 'vue';

    const props = defineProps<{
        modelValue?: DateRange;
        preset?: string;
        presets: { value: string; label: string; shortLabel?: string }[];
        label: string;
        placeholder: string;
        locale: string;
        previousMonthLabel: string;
        nextMonthLabel: string;
        disabled?: boolean;
        minValue?: DateValue;
        maxValue?: DateValue;
        testId?: string;
    }>();
    const emit = defineEmits<{
        'update:modelValue': [value: DateRange];
        'update:preset': [value: string];
    }>();
    const open = ref(false);
    const draft = shallowRef<DateRange>({ start: undefined, end: undefined });
    const formatter = computed(() => new DateFormatter(props.locale, { dateStyle: 'short' }));
    const displayValue = computed(() => {
        const preset = props.presets.find((option) => option.value === props.preset);
        if (preset) return preset.label;
        const range = props.modelValue;
        if (!range?.start || !range.end) return props.placeholder;
        const zone = getLocalTimeZone();
        return formatter.value.formatRange(range.start.toDate(zone), range.end.toDate(zone));
    });
    const testId = (suffix: string) => (props.testId ? `${props.testId}-${suffix}` : undefined);

    function updateOpen(value: boolean) {
        if (props.disabled && value) return;
        if (value) {
            draft.value = {
                start: props.modelValue?.start?.copy(),
                end: props.modelValue?.end?.copy(),
            };
        }
        open.value = value;
    }

    function choosePreset(value: string) {
        if (props.disabled) return;
        emit('update:preset', value);
        open.value = false;
    }

    function chooseDates(value: DateRange) {
        if (props.disabled || !open.value) return;
        draft.value = value;
        if (!value.start || !value.end) return;
        emit('update:modelValue', value);
        open.value = false;
    }

    watch(
        () => props.disabled,
        (disabled) => {
            if (disabled) open.value = false;
        }
    );
</script>

<template>
    <div class="min-w-0">
        <Popover :open="open" @update:open="updateOpen">
            <PopoverTrigger
                :disabled="disabled"
                :aria-label="`${label}: ${displayValue}`"
                :title="displayValue"
                :data-testid="testId('trigger')"
                class="t-control flex h-9 w-full items-center justify-between gap-2 rounded-control border border-transparent bg-surface-sunken px-3 py-2 text-left font-serif text-compact text-text-heading hover:bg-surface-active focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50"
            >
                <span class="truncate">{{ displayValue }}</span>
                <AppIcon name="chevron-down" class="size-4 shrink-0 text-text-secondary" />
            </PopoverTrigger>
            <PopoverContent
                v-if="open"
                align="end"
                side="bottom"
                :side-flip="false"
                :collision-padding="16"
                :aria-label="label"
                :data-testid="testId('content')"
                class="flex max-h-(--reka-popper-available-height) w-72 flex-col p-2 font-serif text-compact text-text-heading"
            >
                <div class="mb-2 flex shrink-0 gap-1" :aria-label="label">
                    <Button
                        v-for="option in presets"
                        :key="option.value"
                        variant="filter"
                        size="xs"
                        class="min-w-0 flex-1"
                        :disabled="disabled"
                        :aria-pressed="preset === option.value"
                        :aria-label="option.label"
                        :title="option.label"
                        :data-testid="testId(option.value)"
                        data-preset
                        @click="choosePreset(option.value)"
                    >
                        <span class="truncate">{{ option.shortLabel ?? option.label }}</span>
                    </Button>
                </div>
                <RangeCalendarRoot
                    v-slot="{ grid, weekDays }"
                    :model-value="draft"
                    :locale="locale"
                    :calendar-label="label"
                    :min-value="minValue"
                    :max-value="maxValue"
                    :disabled="disabled"
                    class="custom-scrollbar-thin min-h-0 overflow-y-auto"
                    prevent-deselect
                    @update:model-value="chooseDates"
                >
                    <RangeCalendarHeader class="mb-1 flex items-center justify-between">
                        <RangeCalendarPrev
                            as-child
                            :aria-label="previousMonthLabel"
                            :data-testid="testId('previous-month')"
                        >
                            <Button variant="ghost" size="icon-sm">
                                <AppIcon name="chevron-right" class="size-4 rotate-180" />
                            </Button>
                        </RangeCalendarPrev>
                        <RangeCalendarHeading class="font-medium" />
                        <RangeCalendarNext
                            as-child
                            :aria-label="nextMonthLabel"
                            :data-testid="testId('next-month')"
                        >
                            <Button variant="ghost" size="icon-sm">
                                <AppIcon name="chevron-right" class="size-4" />
                            </Button>
                        </RangeCalendarNext>
                    </RangeCalendarHeader>
                    <RangeCalendarGrid
                        v-for="month in grid"
                        :key="month.value.toString()"
                        class="w-full table-fixed border-collapse"
                    >
                        <RangeCalendarGridHead>
                            <RangeCalendarGridRow>
                                <RangeCalendarHeadCell
                                    v-for="(day, index) in weekDays"
                                    :key="index"
                                    class="h-6 text-center text-caption font-normal text-text-secondary"
                                >
                                    {{ day }}
                                </RangeCalendarHeadCell>
                            </RangeCalendarGridRow>
                        </RangeCalendarGridHead>
                        <RangeCalendarGridBody>
                            <RangeCalendarGridRow v-for="(week, index) in month.rows" :key="index">
                                <RangeCalendarCell
                                    v-for="day in week"
                                    :key="day.toString()"
                                    :date="day"
                                    class="px-0 py-0.5 text-center"
                                >
                                    <RangeCalendarCellTrigger
                                        as="button"
                                        type="button"
                                        :day="day"
                                        :month="month.value"
                                        class="t-control flex h-6 w-full items-center justify-center rounded-sm text-compact text-text-heading hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[highlighted]:rounded-none data-[highlighted]:bg-surface-selected data-[highlighted-end]:rounded-r-sm data-[highlighted-end]:bg-surface-active-strong data-[highlighted-end]:font-semibold data-[highlighted-start]:rounded-l-sm data-[highlighted-start]:bg-surface-active-strong data-[highlighted-start]:font-semibold data-[outside-view]:text-text-tertiary data-[selected]:rounded-none data-[selected]:bg-surface-selected data-[selection-end]:rounded-r-sm data-[selection-end]:bg-surface-active-strong data-[selection-end]:font-semibold data-[selection-start]:rounded-l-sm data-[selection-start]:bg-surface-active-strong data-[selection-start]:font-semibold"
                                    />
                                </RangeCalendarCell>
                            </RangeCalendarGridRow>
                        </RangeCalendarGridBody>
                    </RangeCalendarGrid>
                </RangeCalendarRoot>
            </PopoverContent>
        </Popover>
    </div>
</template>
