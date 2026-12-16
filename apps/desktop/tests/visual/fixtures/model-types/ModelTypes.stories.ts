import type { Meta, StoryObj } from '@storybook/vue3-vite';

import type { Model, Provider } from '@/app/api/models/administration';
import { getModelTypes } from '@/app/api/models/catalog';
import { setLocale } from '@/i18n';
import ModelDropdownPopup from '@/views/SearchView/components/ModelDropdownPopup/index.vue';
import type { ModelDropdownData } from '@/views/SearchView/types';
import ModelList from '@/views/SettingsView/components/AiServices/components/ModelList.vue';

import { providePreviewCapabilities } from '../search-view/previewDeps';

const provider: Provider = {
    id: 1,
    name: 'Magpie',
    driver: 'openai-compatible',
    api_endpoint: 'http://localhost:9999/v1',
    api_key: null,
    config_json: null,
    logo: 'magpie',
    enabled: 1,
    is_builtin: 1,
    created_at: '',
    updated_at: '',
};
const models: Model[] = [
    { name: 'GPT Chat', model_id: 'gpt-chat', operations: { language: {} } },
    { name: 'GPT Image', model_id: 'gpt-image', operations: { image: {} } },
    { name: 'Text Embedding', model_id: 'text-embedding', operations: { embedding: {} } },
    { name: 'Rerank', model_id: 'rerank', operations: { rerank: {} } },
    { name: 'Chat and Image', model_id: 'mixed', operations: { language: {}, image: {} } },
    { name: 'Unspecified', model_id: 'unknown', operations: undefined },
].map(({ operations, ...model }, index) => ({
    ...model,
    id: index + 1,
    provider_id: 1,
    is_default: index === 0 ? 1 : 0,
    last_used_at: null,
    attachment: 0,
    modalities: null,
    open_weights: 0,
    reasoning: 0,
    reasoning_options: null,
    release_date: null,
    temperature: 0,
    tool_call: 0,
    knowledge: null,
    context_limit: null,
    output_limit: null,
    is_custom_metadata: 0,
    upstream_metadata: operations
        ? JSON.stringify({ operations: JSON.stringify(operations) })
        : null,
    created_at: '',
    updated_at: '',
}));

const data: ModelDropdownData = {
    permissionMode: 'ask',
    speedMode: 'standard',
    activeModelId: 'gpt-chat',
    activeProviderId: 1,
    selectedModelId: 'gpt-image',
    selectedProviderId: 1,
    searchQuery: '',
    toggleShortcut: null,
    models: models
        .filter((model) => {
            const types = getModelTypes(model);
            return types.length === 0 || types.includes('chat') || types.includes('image');
        })
        .map((model) => ({
            id: model.id,
            modelId: model.model_id,
            name: model.name,
            types: getModelTypes(model),
            providerId: 1,
            providerName: provider.name,
            reasoning: 0,
            tool_call: 0,
            modalities: null,
            attachment: 0,
            open_weights: 0,
        })),
};

const meta = { title: 'Models/Type presentation' } satisfies Meta;
export default meta;

function presentation(language: 'zh-CN' | 'en-US'): StoryObj {
    return {
        render: () => ({
            components: { ModelList, ModelDropdownPopup },
            setup() {
                setLocale(language);
                providePreviewCapabilities();
                return { provider, models, data };
            },
            template: `<div class="space-y-6 p-4">
                <section data-testid="type-settings"><ModelList :provider-id="1" :provider="provider" :models="models" :default-model-id="1" /></section>
                <section data-testid="type-picker"><ModelDropdownPopup :data="data" /></section>
            </div>`,
        }),
    };
}

export const Chinese = presentation('zh-CN');
export const English = presentation('en-US');
