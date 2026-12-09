import type { Meta, StoryObj } from '@storybook/vue3-vite';

import CitationPreview from './CitationPreview.vue';

const meta = {
    title: 'Views/SearchView/Citation preview',
    component: CitationPreview,
} satisfies Meta<typeof CitationPreview>;

export default meta;
type Story = StoryObj<typeof meta>;

export const All: Story = {};
