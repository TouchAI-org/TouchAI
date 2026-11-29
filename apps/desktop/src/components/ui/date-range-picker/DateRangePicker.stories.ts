import { CalendarDate } from '@internationalized/date';
import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { ref, shallowRef } from 'vue';

import DateRangePicker from './DateRangePicker.vue';

const meta = {
    title: 'Primitives/DateRangePicker',
    component: DateRangePicker,
    args: {
        label: 'Cleanup time range',
        placeholder: 'Custom dates',
        locale: 'en-US',
        previousMonthLabel: 'Previous month',
        nextMonthLabel: 'Next month',
        preset: 'all',
        presets: [
            { value: 'all', label: 'All time' },
            { value: '7', label: 'Older than 7 days', shortLabel: '7+ days' },
            { value: '30', label: 'Older than 30 days', shortLabel: '30+ days' },
            { value: '90', label: 'Older than 90 days', shortLabel: '90+ days' },
        ],
    },
    render: (args) => ({
        components: { DateRangePicker },
        setup() {
            return { args, selected: shallowRef(args.modelValue), preset: ref(args.preset) };
        },
        template:
            '<div class="w-60"><DateRangePicker v-bind="args" v-model="selected" v-model:preset="preset" @update:model-value="preset = undefined" /></div>',
    }),
} satisfies Meta<typeof DateRangePicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const QuickChoices: Story = {};
export const CustomRange: Story = {
    args: {
        preset: undefined,
        modelValue: { start: new CalendarDate(2026, 9, 1), end: new CalendarDate(2026, 9, 30) },
    },
};
export const Disabled: Story = { args: { disabled: true } };
export const Chinese: Story = {
    args: {
        locale: 'zh-CN',
        label: '清理时间范围',
        placeholder: '指定日期',
        previousMonthLabel: '上个月',
        nextMonthLabel: '下个月',
        presets: [
            { value: 'all', label: '全部时间' },
            { value: '7', label: '7 天以前', shortLabel: '7天前' },
            { value: '30', label: '30 天以前', shortLabel: '30天前' },
            { value: '90', label: '90 天以前', shortLabel: '90天前' },
        ],
    },
};
