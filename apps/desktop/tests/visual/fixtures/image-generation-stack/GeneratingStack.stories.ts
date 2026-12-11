import type { Meta, StoryObj } from '@storybook/vue3-vite';

import GeneratingStack from './GeneratingStack.vue';

export default {
    title: 'Conversation/Generating images',
    component: GeneratingStack,
} satisfies Meta<typeof GeneratingStack>;

export const Three: StoryObj<typeof GeneratingStack> = { args: { count: 3 } };
export const Four: StoryObj<typeof GeneratingStack> = { args: { count: 4 } };
