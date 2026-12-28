import type { Meta, StoryObj } from '@storybook/vue3-vite';

import RemoteImages from './RemoteImages.vue';

const meta = {
    title: 'Tests/Markdown/Remote images',
    component: RemoteImages,
} satisfies Meta<typeof RemoteImages>;

export default meta;
type Story = StoryObj<typeof meta>;

export const PrivacyProtected: Story = { args: { privacyEnabled: true } };
export const PrivacyDisabled: Story = { args: { privacyEnabled: false } };
