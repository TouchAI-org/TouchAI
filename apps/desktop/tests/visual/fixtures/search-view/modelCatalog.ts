import type { ModelOption } from '@/app/api/models/selection';
import type { ModelDropdownItem } from '@/views/SearchView/types';

export const previewModels: ModelOption[] = [
    { model_id: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5', provider_name: 'Anthropic' },
    { model_id: 'gpt-5', name: 'GPT-5', provider_name: 'OpenAI' },
    { model_id: 'gemini-3-pro', name: 'Gemini 3 Pro', provider_name: 'Google' },
    { model_id: 'deepseek-v3', name: 'DeepSeek V3', provider_name: 'DeepSeek' },
].map((model, index) => ({
    ...model,
    id: index + 1,
    provider_id: index + 1,
    provider_driver: 'openai-compatible',
    provider_enabled: 1,
    provider_logo: '',
    is_default: index === 0 ? 1 : 0,
    created_at: '2026-11-13T10:24:00Z',
    updated_at: '2026-11-13T10:24:00Z',
    last_used_at: null,
    attachment: 1,
    modalities: JSON.stringify({ input: ['text', 'image'], output: ['text'] }),
    open_weights: index === 3 ? 1 : 0,
    reasoning: 1,
    reasoning_options: null,
    release_date: null,
    temperature: 1,
    tool_call: 1,
    knowledge: null,
    context_limit: 200000,
    output_limit: 32000,
    is_custom_metadata: 0,
    upstream_metadata: null,
}));

export const previewModelItems: ModelDropdownItem[] = previewModels.map((model) => ({
    id: model.id,
    modelId: model.model_id,
    name: model.name,
    providerId: model.provider_id,
    providerName: model.provider_name,
    reasoning: model.reasoning,
    tool_call: model.tool_call,
    modalities: model.modalities,
    attachment: model.attachment,
    open_weights: model.open_weights,
}));
