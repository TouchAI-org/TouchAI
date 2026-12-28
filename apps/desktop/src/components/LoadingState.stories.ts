import type { Meta, StoryObj } from '@storybook/vue3-vite';

import LoadingState from './LoadingState.vue';

const meta = {
    title: 'Components/LoadingState',
    component: LoadingState,
    args: { fill: 'min' },
} satisfies Meta<typeof LoadingState>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
