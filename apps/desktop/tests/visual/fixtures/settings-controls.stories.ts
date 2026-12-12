import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { provide, ref } from 'vue';

import type { Provider } from '@/app/api/models/administration';
import {
    DEFAULT_PRIVACY_FILTER_SETTINGS,
    DEFAULT_PRIVACY_MODEL_ID,
    PRIVACY_DATA_TYPES,
} from '@/app/api/privacy';
import { DEFAULT_SEARCH_SETTINGS } from '@/app/api/settings/tools';
import { type SettingsWindowApi, settingsWindowApiKey } from '@/app/api/windows/presentation';
import anysearch from '@/assets/logos/providers/anysearch.png';
import semanticScholar from '@/assets/logos/providers/semantic-scholar.png';
import CustomSelect from '@/components/CustomSelect.vue';
import SearchableSelect from '@/components/ui/searchable-select';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { setLocale } from '@/i18n';
import ProviderFormDialog from '@/views/SettingsView/components/AiServices/components/ProviderFormDialog.vue';
import GeneralShortcutSettings from '@/views/SettingsView/components/General/GeneralShortcutSettings.vue';
import SearchShortcutSettings from '@/views/SettingsView/components/General/SearchShortcutSettings.vue';
import NavigationSidebar from '@/views/SettingsView/components/NavigationSidebar.vue';
import PrivacyFilterSection from '@/views/SettingsView/components/PrivacyFilter/index.vue';
import PrivacyModeChoices from '@/views/SettingsView/components/PrivacyFilter/PrivacyModeChoices.vue';
import SearchRoutingDiagram from '@/views/SettingsView/components/Search/components/SearchRoutingDiagram.vue';
import SearchStrategyChoices from '@/views/SettingsView/components/Search/components/SearchStrategyChoices.vue';
import SettingsSearch from '@/views/SettingsView/components/SettingsSearch.vue';
import type { NavigationSection } from '@/views/SettingsView/settingsNavigation';

import { providePreviewCapabilities } from './search-view/previewDeps';

export default { title: 'Views/Settings/Controls' } satisfies Meta;

export const SelectFields: StoryObj<{ longDescriptions: boolean; longList: boolean }> = {
    args: { longDescriptions: false, longList: false },
    render: (args) => ({
        components: { CustomSelect, SearchableSelect },
        setup() {
            const providers = ['OpenAI', 'Anthropic', 'DeepSeek', 'Gemini', 'Ollama'];
            if (args.longList) {
                providers.push(
                    ...Array.from({ length: 25 }, (_, index) => `Provider ${index + 6}`)
                );
            }
            const description = args.longDescriptions
                ? 'OpenAI description with enough words to wrap across several visual lines in the dropdown for verification.'
                : undefined;
            const options = providers.map((label) => ({
                label,
                value: label,
                ...(description ? { description } : {}),
            }));
            return { options, value: ref(providers[0]!), favorite: ref('') };
        },
        template: `<div class="grid w-80 max-w-full gap-4 p-4">
            <CustomSelect v-model="value" :options="options" aria-label="Provider" />
            <CustomSelect v-model="value" :options="options" aria-label="Provider with actions">
                <template #option-actions="{ option }"><button @click="favorite = option.value">{{ favorite === option.value ? 'Favorite' : 'Set favorite' }}</button></template>
            </CustomSelect>
            <SearchableSelect v-model="value" :options="options" search-placeholder="Find a provider" />
        </div>`,
    }),
};

export const SidebarSearch: StoryObj = {
    render: () => ({
        components: { SettingsSearch },
        setup() {
            providePreviewCapabilities();
        },
        template:
            '<div class="w-64 bg-canvas-sunken p-3"><SettingsSearch :collapsed="false" /></div>',
    }),
};

export const Shortcuts: StoryObj = {
    render: () => ({
        components: { SearchShortcutSettings },
        setup() {
            providePreviewCapabilities();
        },
        template: '<SearchShortcutSettings />',
    }),
};

export const GlobalShortcut: StoryObj = {
    render: () => ({
        components: { GeneralShortcutSettings },
        setup() {
            providePreviewCapabilities();
            provide<Pick<SettingsWindowApi, 'getShortcutStatus'>>(settingsWindowApiKey, {
                getShortcutStatus: async () => [false, null],
            });
            setLocale('zh-CN');
        },
        template: '<div class="bg-canvas p-6"><GeneralShortcutSettings /></div>',
    }),
};

export const SearchRoutes: StoryObj = {
    render: () => ({
        components: { SearchRoutingDiagram },
        setup() {
            setLocale('zh-CN');
            return {
                settings: DEFAULT_SEARCH_SETTINGS,
                options: [
                    { value: 'auto', label: 'Auto' },
                    { value: 'anysearch', label: 'AnySearch', iconSrc: anysearch },
                    {
                        value: 'semantic_scholar',
                        label: 'Semantic Scholar',
                        iconSrc: semanticScholar,
                    },
                ],
            };
        },
        template:
            '<SearchRoutingDiagram :settings="settings" :options="options" :disabled="false" />',
    }),
};

export const ChoiceGroups: StoryObj = {
    render: () => ({
        components: { PrivacyModeChoices, SearchStrategyChoices, SegmentedControl },
        setup() {
            setLocale('zh-CN');
            return {
                strategy: ref('capability'),
                privacyMode: ref('model'),
                credential: ref('key'),
                credentialOptions: [
                    { value: 'key', label: '密钥' },
                    { value: 'address', label: '地址' },
                ],
            };
        },
        template: `<div data-testid="settings-choice-groups" class="space-y-6 bg-canvas p-6">
            <section class="space-y-4">
                <h2 class="settings-section-title">搜索模式</h2>
                <div class="settings-row-group p-5">
                    <SearchStrategyChoices v-model="strategy" :disabled="false" />
                </div>
            </section>
            <PrivacyModeChoices v-model="privacyMode" :disabled="false" />
            <div class="flex w-64" data-testid="settings-segmented-track">
                <SegmentedControl v-model="credential" :options="credentialOptions" />
            </div>
        </div>`,
    }),
};

export const PrivacySettings: StoryObj<{ enabled: boolean }> = {
    args: { enabled: true },
    render: (args) => ({
        components: { PrivacyFilterSection },
        setup() {
            let settings = {
                ...DEFAULT_PRIVACY_FILTER_SETTINGS,
                categories: { ...DEFAULT_PRIVACY_FILTER_SETTINGS.categories },
                enabled: args.enabled,
            };
            providePreviewCapabilities({
                getPrivacyFilterSettings: () => settings,
                updatePrivacyFilterSettings: async (next) => {
                    settings = next;
                },
                getRecords: async () => [],
                getDetailRecordIds: async () => [],
                onRecordsChanged: async () => () => {},
                getModels: async () => [
                    {
                        id: DEFAULT_PRIVACY_MODEL_ID,
                        name: 'AstrLink Guard INT8',
                        totalBytes: 1024,
                        supported: true,
                        recommended: true,
                        dataTypes: [...PRIVACY_DATA_TYPES],
                    },
                ],
                getModelStatus: async () => ({
                    modelId: DEFAULT_PRIVACY_MODEL_ID,
                    installed: true,
                    downloading: false,
                    downloadedBytes: 1024,
                    totalBytes: 1024,
                    currentFile: null,
                }),
                onDownloadProgress: async () => () => {},
                releaseModels: async () => {},
            });
            setLocale('zh-CN');
        },
        template: '<div class="bg-canvas p-6"><PrivacyFilterSection /></div>',
    }),
};

export const ProviderDialog: StoryObj<{
    locale: 'zh-CN' | 'en-US';
    mode: 'create' | 'edit';
}> = {
    args: { locale: 'en-US', mode: 'create' },
    render: (args) => ({
        components: { ProviderFormDialog },
        setup() {
            setLocale(args.locale);
            const provider: Provider = {
                id: 1,
                name: 'Custom provider',
                driver: 'openai',
                logo: 'openai',
                api_endpoint: 'https://api.example.com/v1',
                api_key: null,
                config_json: null,
                enabled: 1,
                is_builtin: 0,
                created_at: '2026-12-11T00:00:00Z',
                updated_at: '2026-12-11T00:00:00Z',
            };
            return { args, provider };
        },
        template: '<ProviderFormDialog :mode="args.mode" :provider="provider" />',
    }),
};

export const Navigation: StoryObj = {
    render: () => ({
        components: { NavigationSidebar },
        setup() {
            providePreviewCapabilities();
            setLocale('zh-CN');
            return { activeSection: ref<NavigationSection>('privacy-filter') };
        },
        template: `<div data-testid="settings-navigation-preview" class="h-screen w-fit">
            <NavigationSidebar :active-section="activeSection" @navigate="activeSection = $event" />
        </div>`,
    }),
};
