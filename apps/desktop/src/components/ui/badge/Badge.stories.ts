import type { Meta, StoryObj } from '@storybook/vue3-vite';

import ModelCapabilityTags from '@/components/ModelCapabilityTags.vue';

import Badge from './Badge.vue';

/**
 * Every badge variant, size and tone, including the inactive state.
 *
 * Capability tags use the same semantic palette in model pickers and settings.
 */
const meta = {
    title: 'Primitives/Badge',
    component: Badge,
} satisfies Meta<typeof Badge>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Selection: Story = {
    render: () => ({
        components: { Badge },
        template: `<div class="flex items-center gap-2 p-4">
            <Badge as="button" tone="neutral" :active="true">全部时间</Badge>
            <Badge as="button" tone="neutral" :active="false">30天前</Badge>
        </div>`,
    }),
};

const TONES = ['blue', 'green', 'purple', 'orange', 'indigo', 'gray', 'neutral'] as const;

export const TonesAndSizes: Story = {
    render: () => ({
        components: { Badge },
        data: () => ({ tones: TONES }),
        template: `
            <div class="flex flex-col gap-6 p-8">
                <div class="flex flex-col gap-2">
                    <p class="text-dense text-text-tertiary">toggle, active</p>
                    <div class="flex flex-wrap items-center gap-2">
                        <Badge v-for="tone in tones" :key="tone" :tone="tone">{{ tone }}</Badge>
                    </div>
                </div>
                <div class="flex flex-col gap-2">
                    <p class="text-dense text-text-tertiary">toggle, inactive (all collapse to neutral)</p>
                    <div class="flex flex-wrap items-center gap-2">
                        <Badge v-for="tone in tones" :key="tone" :tone="tone" :active="false">{{ tone }}</Badge>
                    </div>
                </div>
                <div class="flex flex-col gap-2">
                    <p class="text-dense text-text-tertiary">source</p>
                    <div class="flex flex-wrap items-center gap-2">
                        <Badge variant="source">App</Badge>
                        <Badge variant="source">Global</Badge>
                        <Badge variant="source">Built-in</Badge>
                        <Badge variant="source">可选 Key</Badge>
                    </div>
                </div>
                <div class="flex flex-col gap-2">
                    <p class="text-dense text-text-tertiary">tag, with explicit sizes</p>
                    <div class="flex flex-wrap items-center gap-2">
                        <Badge variant="tag" size="sm">built-in</Badge>
                        <Badge variant="tag" size="md">built-in</Badge>
                        <Badge variant="tag" size="sm" tone="purple">custom</Badge>
                        <Badge variant="tag" size="md" tone="green">active</Badge>
                    </div>
                </div>
            </div>
        `,
    }),
};

export const ModelCapabilities: Story = {
    render: () => ({
        components: { ModelCapabilityTags },
        data: () => ({
            model: {
                reasoning: 1,
                tool_call: 1,
                modalities: JSON.stringify({ input: ['text', 'image'], output: ['text'] }),
                attachment: 1,
                open_weights: 1,
            },
        }),
        template: `
            <div class="flex flex-col gap-6 bg-search-surface p-6">
                <div class="flex flex-col gap-3 rounded-card bg-card p-4">
                    <p class="text-sm text-text-primary">模型设置</p>
                    <ModelCapabilityTags :model="model" />
                </div>
                <div class="flex flex-col gap-3 rounded-control bg-row-selected p-4">
                    <p class="text-sm text-text-primary">模型选择</p>
                    <ModelCapabilityTags :model="model" size="sm" />
                </div>
            </div>
        `,
    }),
};

export const OptionKeys: Story = {
    render: () => ({
        components: { Badge },
        template: `
            <div class="flex gap-3 bg-card p-6">
                <Badge v-for="letter in ['A', 'B', 'C', 'D']" :key="letter" variant="option" :active="letter === 'B'">{{ letter }}</Badge>
            </div>
        `,
    }),
};
