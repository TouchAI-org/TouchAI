import type { Meta, StoryObj } from '@storybook/vue3-vite';
import type { ModelSpeedMode, SelectableReasoningLevel } from '@touchai/models/contracts';
import { computed, defineComponent, ref } from 'vue';

import type { ToolPermissionMode } from '@/config/permissions';
import { setLocale } from '@/i18n';
import ModelDropdownPopup from '@/views/SearchView/components/ModelDropdownPopup/index.vue';
import type { ModelDropdownData, ModelDropdownItem } from '@/views/SearchView/types';

import { previewModelItems } from './search-view/modelCatalog';
import { providePreviewCapabilities } from './search-view/previewDeps';

const LightModelPicker = defineComponent({
    components: { ModelDropdownPopup },
    setup() {
        providePreviewCapabilities();
        setLocale('en-US');
        const query = ref('');
        const favoriteModelIds = ref<number[]>([]);
        const permissionMode = ref<ToolPermissionMode>('full-access');
        const providerLogos = [
            'anthropic.png',
            'openai.png',
            'gemini.png',
            'deepseek.png',
        ] as const;
        const reasoningLevels: SelectableReasoningLevel[][] = [
            ['low', 'medium', 'high', 'xhigh', 'max'],
            ['low', 'medium', 'high', 'xhigh', 'max'],
            ['low', 'medium', 'high', 'xhigh', 'max'],
            ['low', 'medium', 'high', 'xhigh', 'max'],
            ['low', 'high'],
        ];
        const modelNames = [
            'Claude Opus 5.5',
            'Claude Sonnet 5.5',
            'Claude Fable 5.2',
            'Claude Haiku 5.5',
            'Claude 3.7 Sonnet',
        ];
        const models: ModelDropdownItem[] = [
            ...modelNames.map((name, index) => ({
                ...previewModelItems[0]!,
                id: index + 1,
                modelId: name.toLowerCase().replaceAll(' ', '-'),
                name,
                providerId: 1,
                providerName: 'Anthropic',
                providerDriver: 'anthropic',
                providerLogo: providerLogos[0],
                reasoningLevel: (['high', 'high', 'xhigh', 'low', 'high'] as const)[index],
                speedModes: index === 0 ? (['standard', 'fast'] as ModelSpeedMode[]) : undefined,
                reasoningLevels: reasoningLevels[index] ?? [],
            })),
            ...previewModelItems.slice(1, 2).map((model, index) => ({
                ...model,
                id: 10 + index,
                providerLogo: providerLogos[index + 1] ?? '',
                providerDriver: model.providerName.toLowerCase(),
                reasoningLevels: ['low', 'medium', 'high', 'max'] as SelectableReasoningLevel[],
            })),
        ];
        const selectedModelId = ref(models[0]!.modelId);
        const selectedProviderId = ref(models[0]!.providerId);
        const reasoningLevel = ref<SelectableReasoningLevel>('high');
        const speedMode = ref<ModelSpeedMode>('standard');
        const data = computed<ModelDropdownData>(() => ({
            favoriteModelIds: favoriteModelIds.value,
            permissionMode: permissionMode.value,
            speedMode: speedMode.value,
            activeModelId: selectedModelId.value,
            activeProviderId: selectedProviderId.value,
            selectedModelId: selectedModelId.value,
            selectedProviderId: selectedProviderId.value,
            reasoningLevel: reasoningLevel.value,
            searchQuery: query.value,
            toggleShortcut: null,
            models,
        }));

        return {
            data,
            permissionMode,
            favoriteModelIds,
            select: async (
                _modelId: number,
                _reasoningLevel: SelectableReasoningLevel | undefined,
                _close: boolean | undefined,
                selectedSpeedMode?: ModelSpeedMode
            ) => {
                const selected = models.find((model) => model.id === _modelId);
                if (selected) {
                    selectedModelId.value = selected.modelId;
                    selectedProviderId.value = selected.providerId;
                }
                if (_reasoningLevel) reasoningLevel.value = _reasoningLevel;
                if (selectedSpeedMode) speedMode.value = selectedSpeedMode;
            },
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
                :on-favorites-change="ids => favoriteModelIds = ids"
                :on-permission-mode-select="mode => permissionMode = mode"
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
