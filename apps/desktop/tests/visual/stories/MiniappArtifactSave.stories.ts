import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import { onBeforeUnmount, provide } from 'vue';

import { miniappsApiKey } from '@/app/api/miniapps';
import { searchWindowApiKey } from '@/app/api/windows/presentation';
import { assembleMiniappsWindow } from '@/app/composition/miniapps';
import { assembleWindowPresentation } from '@/app/composition/windowPresentation';
import MiniappArtifactSave from '@/components/MiniappArtifactSave.vue';
import { setLocale } from '@/i18n';

const meta = {
    decorators: [
        () => ({
            setup() {
                mockWindows('main');
                mockIPC(() => undefined);
                const presentation = assembleWindowPresentation();
                provide(searchWindowApiKey, presentation.search!);
                provide(miniappsApiKey, assembleMiniappsWindow());
                onBeforeUnmount(presentation.dispose);
            },
            template: '<story />',
        }),
    ],
    title: 'Miniapps/Save artifact',
    component: MiniappArtifactSave,
    args: { html: '<span>42</span>', title: 'Calculator' },
    beforeEach() {
        setLocale('en-US');
    },
} satisfies Meta<typeof MiniappArtifactSave>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Chinese: Story = {
    args: { title: '计算器' },
    beforeEach() {
        setLocale('zh-CN');
    },
};
