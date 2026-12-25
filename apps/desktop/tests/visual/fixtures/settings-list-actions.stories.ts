import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { defineComponent, h, provide, reactive, ref, watchEffect } from 'vue';

import type { Provider } from '@/app/api/models/administration';
import { mcpApiKey, type McpManagementApi } from '@/app/api/tools/mcp';
import {
    type McpAdministration,
    mcpAdministrationApiKey,
    type McpServerEntity,
} from '@/app/api/tools/mcpAdministration';
import { setLocale } from '@/i18n';
import { useMcpStore } from '@/stores/mcp';
import ProviderList from '@/views/SettingsView/components/AiServices/components/ProviderList.vue';
import McpServerList from '@/views/SettingsView/components/McpTools/components/McpServerList.vue';

import { providePreviewCapabilities } from './search-view/previewDeps';

const providers: Provider[] = [
    'OpenAI',
    'Anthropic',
    'DeepSeek',
    'Gemini',
    'Ollama',
    'Mistral',
    'Cohere',
].map((name, index) => ({
    id: index + 1,
    name,
    driver: 'openai',
    api_endpoint: '',
    api_key: null,
    config_json: null,
    logo: `${name.toLowerCase()}.svg`,
    enabled: 0,
    is_builtin: 0,
    created_at: '',
    updated_at: '',
}));
const servers: McpServerEntity[] = [
    'Filesystem',
    'GitHub',
    'Browser',
    'Search',
    'SQLite',
    'Memory',
    'Documents',
].map((name, index) => ({
    id: index + 1,
    name,
    transport_type: 'stdio',
    command: 'npx',
    args: null,
    env: null,
    cwd: null,
    url: null,
    headers: null,
    enabled: 0,
    tool_timeout: 30000,
    last_connected_at: null,
    last_error: null,
    version: null,
    created_at: '',
    updated_at: '',
}));
function createNarrowServer(version: string): McpServerEntity {
    return {
        ...servers[0]!,
        id: 1,
        name: 'tapd',
        enabled: 1,
        version,
    };
}
const OVERSIZED_VERSION = '1.30.0-release-candidate-20261225-build-1234567890';
const ConnectedServerSeed = defineComponent({
    setup() {
        useMcpStore().statuses[1] = 'connected';
        return () => h('span', { hidden: true });
    },
});

export default { title: 'Views/Settings/List actions' } satisfies Meta;

export const Lists: StoryObj = {
    render: () => ({
        components: { ProviderList, McpServerList },
        setup() {
            providePreviewCapabilities();
            setLocale('zh-CN');
            provide<Pick<McpAdministration, 'findAllMcpServers'>>(mcpAdministrationApiKey, {
                findAllMcpServers: async () => servers,
            });
            provide<McpManagementApi>(mcpApiKey, {
                listServers: async () => servers,
                listTools: async () => [],
                connectServer: async () => {},
                disconnectServer: async () => {},
                refreshAllServerStatuses: async () => [],
            });
            return {
                providers,
                defaults: new Set<number>(),
                toggling: new Set<number>(),
                providerAdds: ref(0),
                selectedServer: ref<McpServerEntity | null>(null),
            };
        },
        template: `<div data-testid="settings-list-actions" class="flex gap-4 p-4">
            <div class="min-w-0">
                <div class="h-80">
                    <ProviderList :providers="providers" :selected-provider-id="1" :default-model-provider-ids="defaults" @add-custom="providerAdds++" />
                </div>
                <output data-testid="provider-adds">{{ providerAdds }}</output>
            </div>
            <div class="min-w-0">
                <div class="settings-side-panel h-80 w-64">
                    <McpServerList :selected-server="selectedServer" :toggling-servers="toggling" @select="selectedServer = $event" />
                </div>
                <output data-testid="selected-server">{{ selectedServer?.id }}</output>
            </div>
        </div>`,
    }),
};

export const NarrowServerCard: StoryObj<{ oversized: boolean }> = {
    args: { oversized: false },
    render: (args) => ({
        components: { ConnectedServerSeed, McpServerList },
        setup() {
            providePreviewCapabilities();
            setLocale('zh-CN');
            const server = reactive(createNarrowServer('1.30.0'));
            watchEffect(() => {
                server.version = args.oversized ? OVERSIZED_VERSION : '1.30.0';
            });
            provide<Pick<McpAdministration, 'findAllMcpServers'>>(mcpAdministrationApiKey, {
                findAllMcpServers: async () => [server],
            });
            provide<McpManagementApi>(mcpApiKey, {
                listServers: async () => [server],
                listTools: async () => [],
                connectServer: async () => {},
                disconnectServer: async () => {},
                refreshAllServerStatuses: async () => [],
            });
            return {
                toggling: new Set<number>(),
                selectedServer: ref<McpServerEntity | null>(server),
            };
        },
        template: `<div class="p-4">
            <ConnectedServerSeed />
            <div data-testid="narrow-mcp-panel" class="settings-side-panel h-64" style="width: 264px">
                <McpServerList :selected-server="selectedServer" :toggling-servers="toggling" />
            </div>
        </div>`,
    }),
};
