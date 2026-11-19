import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { ref } from 'vue';

import RefreshButton from './RefreshButton.vue';

const meta = {
    title: 'Primitives/RefreshButton',
    component: RefreshButton,
    args: { label: 'Refresh', loading: false },
} satisfies Meta<typeof RefreshButton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Idle: Story = {};
export const Loading: Story = { args: { label: 'Scanning storage', loading: true } };
export const Transition: Story = {
    render: (args) => ({
        components: { RefreshButton },
        setup() {
            return { args, loading: ref(false) };
        },
        template:
            '<label><input v-model="loading" type="checkbox" /> Loading</label><RefreshButton v-bind="args" :loading="loading" />',
    }),
};
