import type { Meta, StoryObj } from '@storybook/vue3-vite';
import type { SelectableReasoningLevel } from '@touchai/models/contracts';
import { computed, defineComponent, ref } from 'vue';

import ModelDropdownPopup from '@/views/SearchView/components/ModelDropdownPopup/index.vue';
import type { ModelDropdownData } from '@/views/SearchView/types';
import {
    filterModelDropdownItems,
    sortModelDropdownItems,
} from '@/views/SearchView/utils/modelSearch';

import { previewModelItems } from './search-view/modelCatalog';
import { providePreviewCapabilities } from './search-view/previewDeps';

const LightModelPicker = defineComponent({
    components: { ModelDropdownPopup },
    setup() {
        providePreviewCapabilities();
        const query = ref('');
        const providerLogos = [
            'anthropic.png',
            'openai.png',
            'gemini.png',
            'deepseek.png',
        ] as const;
        const reasoningLevels: SelectableReasoningLevel[][] = [
            ['low', 'medium', 'high', 'max'],
            ['minimal', 'medium', 'high', 'max'],
            ['low', 'high'],
            ['low', 'medium', 'high', 'max'],
        ];
        const models = previewModelItems.map((model, index) => ({
            ...model,
            providerLogo: providerLogos[index] ?? '',
            providerDriver: model.providerName.toLowerCase(),
            reasoningLevels: reasoningLevels[index] ?? [],
        }));
        const data = computed<ModelDropdownData>(() => ({
            activeModelId: 'claude-sonnet-4-5',
            activeProviderId: 1,
            selectedModelId: 'gpt-5',
            selectedProviderId: 2,
            reasoningLevel: 'high',
            searchQuery: query.value,
            toggleShortcut: null,
            models: sortModelDropdownItems(
                filterModelDropdownItems(models, query.value),
                'provider',
                true
            ),
        }));

        return {
            data,
            select: async () => {},
            updateQuery: (value: string) => {
                query.value = value;
            },
        };
    },
    template: `
        <main
            class="flex min-h-screen items-start justify-center bg-canvas p-4 font-serif"
            style="--search-overlay-max-width: calc(100vw - 2rem); --search-overlay-max-height: calc(100vh - 2rem)"
        >
            <ModelDropdownPopup
                :data="data"
                :on-model-select="select"
                :on-search-query-change="updateQuery"
            />
        </main>
    `,
});

const meta = {
    title: 'Views/Model picker',
    render: () => ({
        components: { LightModelPicker },
        template: '<LightModelPicker />',
    }),
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const LightPaper: Story = {};
