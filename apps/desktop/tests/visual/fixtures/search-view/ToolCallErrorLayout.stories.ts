import type { Meta, StoryObj } from '@storybook/vue3-vite';

import ToolCallErrorLayout from './ToolCallErrorLayout.vue';

const meta = {
    title: 'Views/SearchView/Tool call error layout',
    component: ToolCallErrorLayout,
} satisfies Meta<typeof ToolCallErrorLayout>;

export default meta;
type Story = StoryObj<typeof meta>;

export const LongArguments: Story = {};
