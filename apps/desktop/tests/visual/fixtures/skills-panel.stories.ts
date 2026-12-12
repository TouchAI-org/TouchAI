import type { Meta, StoryObj } from '@storybook/vue3-vite';

import { setLocale } from '@/i18n';
import SkillsPanel from '@/views/SettingsView/components/Skills/SkillsPanel.vue';

const meta = {
    title: 'Views/Settings/Skills panel',
    render: () => ({
        components: { SkillsPanel },
        setup() {
            setLocale('zh-CN');
        },
        template: `<div class="h-screen w-full bg-canvas" data-testid="skills-panel-story">
            <SkillsPanel />
        </div>`,
    }),
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Catalog: Story = {};
