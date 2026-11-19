import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { ref } from 'vue';

import { RadioGroup, RadioOption } from '.';

const meta = {
    title: 'Primitives/RadioGroup',
    component: RadioGroup,
    args: { modelValue: 'sessions', label: 'Database cleanup scope' },
} satisfies Meta<typeof RadioGroup>;

export default meta;
type Story = StoryObj<typeof meta>;

export const States: Story = {
    render: (args) => ({
        components: { RadioGroup, RadioOption },
        setup: () => ({ args }),
        template: `
            <div class="max-w-md p-4">
                <RadioGroup v-bind="args">
                    <RadioOption value="sessions" label="Delete all sessions" description="Messages are deleted too" />
                    <RadioOption value="messages" label="Delete all messages" description="Sessions stay" />
                    <RadioOption value="all" label="All local data and settings" disabled />
                </RadioGroup>
            </div>
        `,
    }),
};

export const RangeTags: Story = {
    render: () => ({
        components: { RadioGroup, RadioOption },
        setup: () => ({ value: ref('all') }),
        template: `<div class="max-w-xl p-4">
            <RadioGroup v-model="value" variant="tags" label="清理时间范围">
                <RadioOption variant="tag" value="all" label="全部时间" />
                <RadioOption variant="tag" value="7" label="7 天以前" />
                <RadioOption variant="tag" value="30" label="30 天以前" />
                <RadioOption variant="tag" value="90" label="90 天以前" />
                <RadioOption variant="tag" value="custom" label="指定日期" disabled />
            </RadioGroup>
        </div>`,
    }),
};
