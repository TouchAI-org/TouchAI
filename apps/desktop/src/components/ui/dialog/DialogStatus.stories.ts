import DialogShell from '@components/DialogShell.vue';
import type { Meta, StoryObj } from '@storybook/vue3-vite';

import DialogStatus from './DialogStatus.vue';

const meta = {
    title: 'Primitives/DialogStatus',
    component: DialogStatus,
    args: { title: 'Export backup', message: 'Preparing data', icon: 'refresh', spinning: true },
    render: (args) => ({
        components: { DialogShell, DialogStatus },
        setup: () => ({ args }),
        template:
            '<DialogShell max-width-class="max-w-sm"><DialogStatus v-bind="args" /></DialogShell>',
    }),
} satisfies Meta<typeof DialogStatus>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Progress: Story = {};
export const Completed: Story = {
    args: {
        title: 'Clean up space',
        message: '28 files deleted, 30 MB released',
        icon: 'check-circle',
        spinning: false,
    },
};
export const Error: Story = {
    args: {
        title: 'Move data',
        message: 'Choose an empty folder',
        icon: 'x-circle',
        spinning: false,
    },
};

export const Confirmation: Story = {
    args: {
        title: 'Move data',
        message: 'TouchAI restarts when ready',
        icon: 'information-circle',
        spinning: false,
    },
};
