import type { Meta, StoryObj } from '@storybook/vue3-vite';

import { setLocale } from '@/i18n';
import BuiltInToolList from '@/views/SettingsView/components/BuiltInTools/components/BuiltInToolList.vue';
import type { BuiltInToolEntity } from '@/views/SettingsView/components/BuiltInTools/types';

function createTools(count: number): BuiltInToolEntity[] {
    return Array.from({ length: count }, (_, index) => ({
        id: index + 1,
        tool_id: `tool_${index + 1}`,
        display_name: `工具 ${index + 1}`,
        description: `第 ${index + 1} 个内置工具的能力说明`,
        enabled: index % 3 === 0 ? 1 : 0,
        risk_level: 'low' as const,
        config_json: null,
        last_used_at: null,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
    }));
}

const meta = {
    title: 'Views/Settings/Scroll fade list',
    render: (args: { count: number }) => ({
        components: { BuiltInToolList },
        setup() {
            setLocale('zh-CN');
            return { tools: createTools(args.count), selected: null };
        },
        template: `<div class="flex h-96 w-80 flex-col bg-surface-raised" data-testid="scroll-fade-panel">
            <BuiltInToolList :tools="tools" :selected-tool-id="selected" />
        </div>`,
    }),
} satisfies Meta<{ count: number }>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Overflowing: Story = {
    args: { count: 18 },
};

export const Fits: Story = {
    args: { count: 2 },
};
