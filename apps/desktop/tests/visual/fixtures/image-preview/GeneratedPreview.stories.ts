import type { Meta, StoryObj } from '@storybook/vue3-vite';

import GeneratedPreview from './GeneratedPreview.vue';

export default {
    title: 'Conversation/Generated preview',
    component: GeneratedPreview,
} satisfies Meta<typeof GeneratedPreview>;

export const Default: StoryObj<typeof GeneratedPreview> = {};
export const Narrow: StoryObj<typeof GeneratedPreview> = { args: { width: 420 } };
export const Single: StoryObj<typeof GeneratedPreview> = { args: { count: 1 } };
