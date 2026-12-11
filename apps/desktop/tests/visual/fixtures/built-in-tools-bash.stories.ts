import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { provide, ref } from 'vue';

import {
    type BashShellPreference,
    type ToolSettingsApi,
    toolSettingsApiKey,
} from '@/app/api/settings/tools';
import { setLocale } from '@/i18n';
import BashToolConfig from '@/views/SettingsView/components/BuiltInTools/components/BashToolConfig.vue';
import type { BashToolConfig as BashToolConfigValue } from '@/views/SettingsView/components/BuiltInTools/types';

const STUB_DIRECTORY = 'D:\\Project\\TouchAI';

function provideToolSettingsApi(): void {
    const stub: Partial<ToolSettingsApi> = {
        initialize: async () => {},
        refresh: async () => {},
        availableBashShells: async () => ['bash', 'pwsh'] as Exclude<BashShellPreference, 'auto'>[],
        getBashShellPreference: () => 'auto',
        updateBashShellPreference: async () => {},
        pickBashWorkingDirectory: async () => STUB_DIRECTORY,
        subscribe: () => () => {},
    };
    provide<ToolSettingsApi>(toolSettingsApiKey, stub as ToolSettingsApi);
}

function createConfig(directories: string[] = []): BashToolConfigValue {
    return {
        approvalMode: 'high_risk',
        defaultWorkingDirectory: 'D:\\Project',
        allowedWorkingDirectories: directories,
        timeoutMs: 30000,
        maxOutputChars: 20000,
        compactOutput: true,
    };
}

const meta = {
    title: 'Views/Settings/Built-in tools',
    render: (args: { directories: string[] }) => ({
        components: { BashToolConfig },
        setup() {
            setLocale('zh-CN');
            provideToolSettingsApi();
            const config = ref(createConfig(args.directories));
            return { config };
        },
        template:
            '<div class="settings-page-wide bg-canvas p-6"><BashToolConfig v-model="config" /></div>',
    }),
} satisfies Meta<{ directories: string[] }>;

export default meta;
type Story = StoryObj<typeof meta>;

export const AllowedDirectoriesEmpty: Story = {
    args: { directories: [] },
};

export const AllowedDirectoriesList: Story = {
    args: { directories: [STUB_DIRECTORY, 'D:\\Project\\TouchAI\\.worktrees'] },
};
