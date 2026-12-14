import type { Meta, StoryObj } from '@storybook/vue3-vite';

import ImageRegions from './ImageRegions.vue';

export default { title: 'Conversation/Image regions', component: ImageRegions } satisfies Meta<
    typeof ImageRegions
>;
export const Editor: StoryObj<typeof ImageRegions> = {};
