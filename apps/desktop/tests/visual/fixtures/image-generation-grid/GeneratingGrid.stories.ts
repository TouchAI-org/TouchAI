import type { Meta, StoryObj } from '@storybook/vue3-vite';

import GeneratingGrid from './GeneratingGrid.vue';

export default {
    title: 'Conversation/Generating images',
    component: GeneratingGrid,
} satisfies Meta<typeof GeneratingGrid>;

export const Three: StoryObj<typeof GeneratingGrid> = { args: { count: 3 } };
export const Four: StoryObj<typeof GeneratingGrid> = { args: { count: 4 } };
