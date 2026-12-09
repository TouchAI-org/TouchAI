import type { Meta, StoryObj } from '@storybook/vue3-vite';

import { ScrollArea, ScrollAreaViewport } from './index';

const meta = {
    title: 'Primitives/ScrollArea',
    component: ScrollArea,
    render: (args) => ({
        components: { ScrollArea, ScrollAreaViewport },
        setup: () => ({ args }),
        template: `<ScrollArea v-bind="args" class="w-72 border border-border">
            <ScrollAreaViewport class="h-56" aria-label="Files">
                <div v-for="index in 100" :key="index" class="px-4 py-2 font-serif text-compact text-text-heading hover:bg-surface-hover">File {{ index }}</div>
            </ScrollAreaViewport>
        </ScrollArea>`,
    }),
} satisfies Meta<typeof ScrollArea>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Hover: Story = {};
export const Visible: Story = { args: { type: 'always' } };
