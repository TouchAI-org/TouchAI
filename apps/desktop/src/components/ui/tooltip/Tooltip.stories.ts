import type { Meta, StoryObj } from '@storybook/vue3-vite';

import Button from '../button/Button.vue';
import Switch from '../switch/Switch.vue';
import { Tooltip, TooltipContent, TooltipTrigger } from './index';

/**
 * A tooltip, open.
 *
 * The tooltip surface (radius, padding, text size, arrow offset) is only visible
 * while hovering, so a screen-level baseline almost never captures it. Rendering it
 * open covers a component that otherwise has no visual coverage at all.
 */
const meta = {
    title: 'Primitives/Tooltip',
    component: Tooltip,
} satisfies Meta<typeof Tooltip>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Open: Story = {
    args: {
        open: true,
    },
    render: () => ({
        components: { Tooltip, TooltipContent, TooltipTrigger, Button },
        data: () => ({ open: true }),
        template: `
            <div class="flex min-h-screen items-center justify-center">
                <Tooltip :open="open" @update:open="open = $event">
                    <TooltipTrigger as-child>
                        <Button variant="outline">新建会话</Button>
                    </TooltipTrigger>
                    <TooltipContent>Ctrl+N</TooltipContent>
                </Tooltip>
            </div>
        `,
    }),
};

/** The transparent host is larger than the visible native window. */
export const WindowEdges: Story = {
    render: () => ({
        components: { Tooltip, TooltipContent, TooltipTrigger, Button, Switch },
        data: () => ({ shown: true, checked: true }),
        template: `
            <div class="p-24">
                <section data-tooltip-boundary="window" data-testid="tooltip-window"
                    class="relative flex h-60 w-80 flex-col justify-between overflow-hidden rounded-window bg-background p-2">
                    <div class="flex justify-between">
                        <Tooltip v-if="shown" text="暂停会话">
                            <TooltipTrigger as-child><Button data-testid="top-left" size="icon-sm">L</Button></TooltipTrigger>
                        </Tooltip>
                        <Tooltip text="设置 / Settings">
                            <TooltipTrigger as-child><Button data-testid="top-right" size="icon-sm">R</Button></TooltipTrigger>
                        </Tooltip>
                    </div>
                    <Button data-testid="remove-trigger" @click="shown = false">Remove</Button>
                    <button title="Renderer-owned hint" data-testid="external-title">External</button>
                    <Tooltip as-child text="启用服务"><Switch v-model="checked" aria-label="启用服务" /></Tooltip>
                    <Tooltip text="C:\\very-long-folder-name\\very-long-folder-name\\very-long-folder-name\\very-long-folder-name\\file.txt">
                        <TooltipTrigger as-child><Button data-testid="bottom-right" class="self-end" size="icon-sm">B</Button></TooltipTrigger>
                    </Tooltip>
                </section>
            </div>
        `,
    }),
};

export const CompactWindow: Story = {
    render: () => ({
        components: { Tooltip, Button },
        template: `<div class="p-24"><section data-tooltip-boundary="window" data-testid="tooltip-window" class="flex h-15 w-80 items-center overflow-hidden rounded-window bg-background px-4"><Tooltip as-child text="切换模型"><Button data-testid="compact-trigger" size="icon-md">M</Button></Tooltip></section></div>`,
    }),
};

/** A tooltip outside a conversation must not inherit another window's conversation boundary. */
export const UnrelatedConversationBoundary: Story = {
    render: () => ({
        components: { Tooltip, Button },
        template: `
            <div class="p-12">
                <div class="search-view-container pointer-events-none fixed top-0 right-full h-40 w-80">
                    <div data-tooltip-conversation-boundary class="absolute inset-x-0 top-12 bottom-0" />
                </div>
                <section
                    data-tooltip-boundary="window"
                    data-testid="settings-boundary"
                    class="flex h-52 w-80 items-center justify-center rounded-window bg-background"
                >
                    <Tooltip as-child text="设置项提示">
                        <Button data-testid="outside-conversation-trigger">Outside</Button>
                    </Tooltip>
                </section>
            </div>
        `,
    }),
};
