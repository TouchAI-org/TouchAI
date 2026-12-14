import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { DialogTrigger } from 'reka-ui';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { ListRow } from '@/components/ui/list-row';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import { Tooltip } from '@/components/ui/tooltip';
import ModelDropdownPopup from '@/views/SearchView/components/ModelDropdownPopup/index.vue';
import type { ModelDropdownData } from '@/views/SearchView/types';

import { previewModelItems } from './search-view/modelCatalog';
import { providePreviewCapabilities } from './search-view/previewDeps';

const meta = {
    title: 'UI/Hairline surfaces',
    render: () => ({
        components: {
            Button,
            Card,
            Dialog,
            DialogContent,
            DialogTitle,
            DialogTrigger,
            DropdownMenu,
            DropdownMenuContent,
            DropdownMenuItem,
            DropdownMenuTrigger,
            Input,
            ListRow,
            ModelDropdownPopup,
            Popover,
            PopoverContent,
            PopoverTrigger,
            Select,
            SelectContent,
            SelectItem,
            SelectTrigger,
            SelectValue,
            Tooltip,
        },
        setup() {
            providePreviewCapabilities();
            const data: ModelDropdownData = {
                permissionMode: 'ask',
                speedMode: 'standard',
                activeModelId: 'claude-sonnet-4-5',
                activeProviderId: 1,
                selectedModelId: 'gpt-5',
                selectedProviderId: 2,
                searchQuery: '',
                toggleShortcut: null,
                models: previewModelItems.map((model) => ({ ...model, providerId: 2 })),
            };
            return { data };
        },
        template: `
            <div data-testid="edge-surfaces" data-tooltip-boundary class="min-h-screen bg-canvas p-6 font-serif">
                <div class="flex flex-wrap items-start gap-6">
                    <ModelDropdownPopup :data="data" />
                    <div class="flex w-80 flex-col gap-3">
                        <ListRow state="selected" data-testid="session-selected">Selected session</ListRow>
                        <ListRow state="active" data-testid="session-active">Active session</ListRow>
                        <Card data-testid="flat-card">Content card</Card>
                        <Card variant="attachment" data-testid="attachment-card">Attachment</Card>
                        <Input aria-label="Address" model-value="https://example.com" />
                        <Input aria-label="Filled address" variant="filled" model-value="https://example.com" />
                        <Input aria-label="Invalid address" variant="filled" model-value="example" invalid />
                        <div class="settings-row-group">
                            <div class="p-3">Settings</div>
                            <div class="hairline-t p-3" data-testid="divider">Details</div>
                        </div>
                        <div data-testid="settings-window" class="window-shell window-shell-floating h-15 p-4">Settings window</div>
                        <div data-testid="search-window" class="search-view-container search-view-surface-card search-surface-elevated h-15 border-0 p-4">Search window</div>
                        <div class="flex flex-wrap gap-3">
                            <Button variant="outline">Outline</Button>
                            <Button variant="floating" size="icon-sm" aria-label="Floating">+</Button>
                            <Popover>
                                <PopoverTrigger as-child><Button variant="secondary">Popover</Button></PopoverTrigger>
                                <PopoverContent data-testid="popover-surface" class="p-4">Popover content</PopoverContent>
                            </Popover>
                            <DropdownMenu>
                                <DropdownMenuTrigger as-child><Button variant="secondary">Menu</Button></DropdownMenuTrigger>
                                <DropdownMenuContent data-testid="menu-surface"><DropdownMenuItem>Menu item</DropdownMenuItem></DropdownMenuContent>
                            </DropdownMenu>
                            <Dialog>
                                <DialogTrigger as-child><Button variant="secondary">Dialog</Button></DialogTrigger>
                                <DialogContent data-testid="dialog-surface"><DialogTitle>Dialog title</DialogTitle></DialogContent>
                            </Dialog>
                            <Tooltip as-child text="Tooltip content" :delay="0"><Button variant="secondary">Tooltip</Button></Tooltip>
                        </div>
                        <Select default-value="one">
                            <SelectTrigger aria-label="Choice"><SelectValue /></SelectTrigger>
                            <SelectContent data-testid="select-surface"><SelectItem value="one">First</SelectItem></SelectContent>
                        </Select>
                    </div>
                </div>
            </div>`,
    }),
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;
export const Surfaces: Story = {};
