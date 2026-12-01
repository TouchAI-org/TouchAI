import type { Meta, StoryObj } from '@storybook/vue3-vite';

import { DEFAULT_SEARCH_SETTINGS } from '@/app/api/settings/tools';
import anysearch from '@/assets/logos/providers/anysearch.png';
import semanticScholar from '@/assets/logos/providers/semantic-scholar.png';
import { setLocale } from '@/i18n';
import SearchShortcutSettings from '@/views/SettingsView/components/General/SearchShortcutSettings.vue';
import SearchRoutingDiagram from '@/views/SettingsView/components/Search/components/SearchRoutingDiagram.vue';
import SettingsSearch from '@/views/SettingsView/components/SettingsSearch.vue';

import { providePreviewCapabilities } from './search-view/previewDeps';

export default { title: 'Views/Settings/Controls' } satisfies Meta;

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
