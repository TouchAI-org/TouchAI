import type { Meta, StoryObj } from '@storybook/vue3-vite';

import ScopeDialogBody from './ScopeDialogBody.vue';

const meta = {
    title: 'Settings/Scope dialog body',
    component: ScopeDialogBody,
} satisfies Meta<typeof ScopeDialogBody>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Open: Story = {};
