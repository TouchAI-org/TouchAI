import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { ref } from 'vue';

import { DEFAULT_SEARCH_SETTINGS } from '@/app/api/settings/tools';
import anysearch from '@/assets/logos/providers/anysearch.png';
import semanticScholar from '@/assets/logos/providers/semantic-scholar.png';
import CustomSelect from '@/components/CustomSelect.vue';
import SearchableSelect from '@/components/SearchableSelect.vue';
import { setLocale } from '@/i18n';
import SearchShortcutSettings from '@/views/SettingsView/components/General/SearchShortcutSettings.vue';
import SearchRoutingDiagram from '@/views/SettingsView/components/Search/components/SearchRoutingDiagram.vue';
import SettingsSearch from '@/views/SettingsView/components/SettingsSearch.vue';

import { providePreviewCapabilities } from './search-view/previewDeps';

export default { title: 'Views/Settings/Controls' } satisfies Meta;

export const SelectFields: StoryObj<{ longDescriptions: boolean }> = {
    args: { longDescriptions: false },
    render: (args) => ({
        components: { CustomSelect, SearchableSelect },
        setup() {
            const providers = ['OpenAI', 'Anthropic', 'DeepSeek', 'Gemini', 'Ollama'];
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
