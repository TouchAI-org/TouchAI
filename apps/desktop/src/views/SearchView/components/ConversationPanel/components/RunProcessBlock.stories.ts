import type { Meta, StoryObj } from '@storybook/vue3-vite';

import RunProcessBlock from './RunProcessBlock.vue';

const meta = {
    title: 'Conversation/RunProcessBlock',
    component: RunProcessBlock,
    args: {
        isStreaming: false,
        canCollapse: true,
        timestamp: new Date('2026-10-26T11:59:55.000Z').getTime(),
        startedAt: new Date('2026-10-26T11:59:55.000Z').getTime(),
        durationMs: 5_000,
    },
    render: (args) => ({
        components: { RunProcessBlock },
        setup: () => ({ args }),
        template:
            '<div class="p-4"><RunProcessBlock v-bind="args"><p>Process output</p></RunProcessBlock></div>',
    }),
} satisfies Meta<typeof RunProcessBlock>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Completed: Story = {};
export const Active: Story = { args: { isStreaming: true, canCollapse: false } };
