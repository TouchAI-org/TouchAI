import type { Meta, StoryObj } from '@storybook/vue3-vite';

import ConversationLayout from './ConversationLayout.vue';

const meta = {
    title: 'Views/SearchView/Conversation layout',
    component: ConversationLayout,
} satisfies Meta<typeof ConversationLayout>;

export default meta;
export const Scrolling: StoryObj<typeof meta> = {};
export const Short: StoryObj<typeof meta> = { args: { short: true } };
export const Waiting: StoryObj<typeof meta> = { args: { waiting: true } };
export const Wide: StoryObj<typeof meta> = { args: { width: 1200 } };
export const Approval: StoryObj<typeof meta> = { args: { request: 'approval' } };
export const Questions: StoryObj<typeof meta> = { args: { request: 'questions' } };
