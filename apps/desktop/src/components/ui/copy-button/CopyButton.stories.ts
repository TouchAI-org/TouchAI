import type { Meta, StoryObj } from '@storybook/vue3-vite';

import CopyButton from './CopyButton.vue';

const meta = {
    title: 'Primitives/CopyButton',
    component: CopyButton,
    args: {
        copy: async () => true,
        copyLabel: 'Copy',
        copiedLabel: 'Copied',
        appearance: 'code',
    },
} satisfies Meta<typeof CopyButton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Code: Story = {
    render: (args) => ({
        components: { CopyButton },
        setup: () => ({
            storyArgs: {
                ...args,
                copy: async () => true,
            },
        }),
        template:
            '<div class="flex min-h-screen items-center justify-center p-6"><CopyButton v-bind="storyArgs" /></div>',
    }),
};

/** Reading an image original takes long enough for the loading icon to show. */
export const SlowCopy: Story = {
    render: (args) => ({
        components: { CopyButton },
        setup: () => ({
            storyArgs: {
                ...args,
                copy: () =>
                    new Promise<boolean>((resolve) => {
                        setTimeout(() => resolve(true), 1200);
                    }),
            },
        }),
        template:
            '<div class="flex min-h-screen items-center justify-center p-6"><CopyButton v-bind="storyArgs" /></div>',
    }),
};
