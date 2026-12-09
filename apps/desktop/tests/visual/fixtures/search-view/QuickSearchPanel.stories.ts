import type { Meta, StoryObj } from '@storybook/vue3-vite';

import QuickSearchPanelPreview from './QuickSearchPanelPreview.vue';

const meta = {
    title: 'Views/SearchView/Quick search results',
    component: QuickSearchPanelPreview,
} satisfies Meta<typeof QuickSearchPanelPreview>;

export default meta;
type Story = StoryObj<typeof meta>;

export const GridResults: Story = {};
