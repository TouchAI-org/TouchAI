import type { Meta, StoryObj } from '@storybook/vue3-vite';

import FullWindow from './FullWindow.vue';

const meta = {
    title: 'Views/SearchView/Main window showcase',
    component: FullWindow,
} satisfies Meta<typeof FullWindow>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Everything: Story = {};

export const ChineseEverything: Story = {
    args: { windowWidth: 750, language: 'zh-CN' },
};

export const NarrowEverything: Story = {
    args: { windowWidth: 420, language: 'zh-CN' },
};

export const Conversation: Story = {
    args: { mode: 'conversation', windowWidth: 750, language: 'zh-CN' },
};

export const NarrowConversation: Story = {
    args: { mode: 'conversation', windowWidth: 420, language: 'zh-CN' },
};
