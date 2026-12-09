// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3

import type { Meta, StoryObj } from '@storybook/vue3-vite';

import ToolActivityHeader from '@/views/SearchView/components/ConversationPanel/components/ToolActivityHeader.vue';

const meta = {
    title: 'Components/Tool activity header',
    component: ToolActivityHeader,
    parameters: {
        layout: 'centered',
    },
} satisfies Meta<typeof ToolActivityHeader>;

export default meta;
type Story = StoryObj<typeof meta>;

export const IconAndSummary: Story = {
    args: {
        active: false,
        summary: '正在点击',
        icon: 'cursor',
        duration: '340ms',
    },
};
