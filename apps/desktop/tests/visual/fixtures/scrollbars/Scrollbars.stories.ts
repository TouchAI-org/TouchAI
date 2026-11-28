import type { Meta, StoryObj } from '@storybook/vue3-vite';

import Scrollbars from './Scrollbars.vue';

const meta = { title: 'Primitives/Scrollbars', component: Scrollbars } satisfies Meta<
    typeof Scrollbars
>;
export default meta;
export const AllSurfaces: StoryObj<typeof meta> = {};
