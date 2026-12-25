import type { Meta, StoryObj } from '@storybook/vue3-vite';
import type { ModelSpeedMode, SelectableReasoningLevel } from '@touchai/models/contracts';
import { computed, defineComponent, ref } from 'vue';

import type { ToolPermissionMode } from '@/config/permissions';
import { setLocale } from '@/i18n';
import ModelDropdownPopup from '@/views/SearchView/components/ModelDropdownPopup/index.vue';
import type { ModelDropdownData, ModelDropdownItem } from '@/views/SearchView/types';

import { previewModelItems } from './search-view/modelCatalog';
import { providePreviewCapabilities } from './search-view/previewDeps';
import SearchInputPreview from './search-view/SearchInputPreview.vue';

const LightModelPicker = defineComponent({
    components: { ModelDropdownPopup, SearchInputPreview },
    props: { compact: Boolean, empty: Boolean, longNames: Boolean },
    setup(props) {
        providePreviewCapabilities();
        setLocale(props.compact ? 'zh-CN' : 'en-US');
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
            props.longNames ? 'Claude Opus 5.5 (Research Preview)' : 'Claude Opus 5.5',
            'Claude Sonnet 5.5',
            'Claude Fable 5.2',
            'Claude Haiku 5.5',
            'Claude 3.7 Sonnet',
        ];
        const models: ModelDropdownItem[] = props.empty
            ? []
            : [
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
                      reasoningLevels: reasoningLevels[index] ?? [],
                  })),
                  ...previewModelItems.slice(1, 2).map((model, index) => ({
                      ...model,
                      name: props.longNames
                          ? 'GPT-5 with an exceptionally long custom model name that exceeds the model picker width limit'
                          : model.name,
                      id: 10 + index,
                      providerLogo: providerLogos[index + 1] ?? '',
                      providerDriver: model.providerName.toLowerCase(),
                      reasoningLevels: [
                          'low',
                          'medium',
                          'high',
                          'max',
                      ] as SelectableReasoningLevel[],
                  })),
              ];
        const selectedModelId = ref(models[0]?.modelId ?? '');
        const selectedProviderId = ref<number | null>(models[0]?.providerId ?? null);
        const reasoningLevel = ref<SelectableReasoningLevel>('high');
        const speedMode = ref<ModelSpeedMode>('standard');
        const data = computed<ModelDropdownData>(() => ({
            favoriteModelIds: favoriteModelIds.value,
            permissionMode: permissionMode.value,
            speedMode: speedMode.value,
            activeModelId: selectedModelId.value,
            activeProviderId: selectedProviderId.value ?? 0,
            selectedModelId: selectedModelId.value,
            selectedProviderId: selectedProviderId.value,
            reasoningLevel: reasoningLevel.value,
            searchQuery: query.value,
            toggleShortcut: null,
            models,
        }));

        return {
            data,
            workAreaHeight: window.innerHeight,
            permissionMode,
            speedMode,
            favoriteModelIds,
            select: async (_modelId: number, _reasoningLevel?: SelectableReasoningLevel) => {
                const selected = models.find((model) => model.id === _modelId);
                if (selected) {
                    selectedModelId.value = selected.modelId;
                    selectedProviderId.value = selected.providerId;
                }
                if (_reasoningLevel) reasoningLevel.value = _reasoningLevel;
            },
            updateQuery: (value: string) => {
                query.value = value;
            },
        };
    },
    template: `
        <main v-if="compact" class="flex min-h-screen items-center justify-center bg-canvas font-serif">
            <div data-testid="editor-row" class="search-view-container search-view-surface-card search-surface-elevated relative flex min-h-15 max-w-full flex-col border-0" style="width: 750px">
                <SearchInputPreview :models="data.models" :compact-work-area-height="workAreaHeight" />
            </div>
        </main>
        <main v-else
            class="flex min-h-screen items-start justify-center bg-canvas p-4 font-serif"
            style="--search-overlay-max-width: calc(100vw - 2rem); --search-overlay-max-height: calc(100vh - 2rem)"
        >
            <ModelDropdownPopup
                :data="data"
                :on-model-select="select"
                :on-favorites-change="ids => favoriteModelIds = ids"
                :on-permission-mode-select="mode => permissionMode = mode"
                :on-speed-mode-select="mode => speedMode = mode"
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

export const Compact: Story = {
    render: () => ({
        components: { LightModelPicker },
        template: '<LightModelPicker compact />',
    }),
};

export const Empty: Story = {
    render: () => ({
        components: { LightModelPicker },
        template: '<LightModelPicker empty />',
    }),
};

export const LongNames: Story = {
    render: () => ({
        components: { LightModelPicker },
        template: '<LightModelPicker long-names />',
    }),
};
