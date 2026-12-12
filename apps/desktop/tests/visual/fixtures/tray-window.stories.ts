import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { provide } from 'vue';

import { type TrayWindowApi, trayWindowApiKey } from '@/app/api/windows/presentation';
import { setLocale } from '@/i18n';
import TrayView from '@/views/TrayView/index.vue';

const meta = {
    title: 'Views/Tray/Window',
    component: TrayView,
    render: () => ({
        components: { TrayView },
        setup() {
            setLocale('zh-CN');
            const tray: TrayWindowApi = {
                showSearch: async () => {},
                openSettings: async () => {},
                quit: async () => {},
                closeMenu: async () => {},
                onBlur: async () => () => {},
            };
            provide(trayWindowApiKey, tray);
        },
        template: `
            <div class="min-h-screen bg-canvas p-6">
                <div data-testid="tray-viewport" class="overflow-hidden" style="width: calc(140px + var(--spacing-window-gutter) * 2); height: calc(134px + var(--spacing-window-gutter) * 2)">
                    <TrayView />
                </div>
            </div>`,
    }),
} satisfies Meta<typeof TrayView>;

export default meta;
type Story = StoryObj<typeof meta>;
export const Menu: Story = {};
