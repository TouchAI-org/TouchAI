import type { Model, Provider } from '@database/schema';
import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { setLocale } from '@/i18n';
import ModelList from '@/views/SettingsView/components/AiServices/components/ModelList.vue';
import ProviderConfig from '@/views/SettingsView/components/AiServices/components/ProviderConfig.vue';
import ProviderFormDialog from '@/views/SettingsView/components/AiServices/components/ProviderFormDialog.vue';
import ProviderList from '@/views/SettingsView/components/AiServices/components/ProviderList.vue';

const { alertErrorMock, alertWarningMock } = vi.hoisted(() => ({
    alertErrorMock: vi.fn(),
    alertWarningMock: vi.fn(),
}));

vi.mock('@composables/useAlert', () => ({
    useAlert: () => ({
        error: alertErrorMock,
        warning: alertWarningMock,
    }),
}));

vi.mock('@components/AppIcon.vue', () => ({
    default: {
        name: 'AppIcon',
        props: ['name'],
        template: '<span data-testid="app-icon" />',
    },
}));

vi.mock('@components/ModelLogo.vue', () => ({
    default: {
        name: 'ModelLogo',
        props: ['name'],
        template: '<span data-testid="model-logo">{{ name }}</span>',
    },
}));

vi.mock('@components/ModelCapabilityTags.vue', () => ({
    default: {
        name: 'ModelCapabilityTags',
        template: '<span data-testid="capability-tags" />',
    },
}));

vi.mock('@components/DialogShell.vue', () => ({
    default: {
        name: 'DialogShell',
        template: '<section data-testid="dialog-shell"><slot /></section>',
    },
}));

vi.mock('@components/CustomSelect.vue', () => ({
    default: {
        name: 'CustomSelect',
        props: ['modelValue', 'options'],
        emits: ['update:modelValue'],
        template:
            '<select data-testid="custom-select"><option v-for="option in options" :key="option.value">{{ option.label }}</option></select>',
    },
}));

vi.mock('@components/PasswordInput.vue', () => ({
    default: {
        name: 'PasswordInput',
        props: ['modelValue', 'placeholder'],
        template: '<input data-testid="password-input" :placeholder="placeholder" />',
    },
}));

vi.mock('@components/ui/button', () => ({
    Button: {
        name: 'Button',
        props: ['variant'],
        template: '<button><slot /></button>',
    },
}));

vi.mock('@components/ui/input', () => ({
    Input: {
        name: 'Input',
        props: ['modelValue', 'placeholder'],
        emits: ['update:modelValue'],
        template:
            '<input :value="modelValue" :placeholder="placeholder" @input="$emit(\'update:modelValue\', $event.target.value)" />',
    },
}));

vi.mock('@/views/SettingsView/components/AiServices/components/ModelFormDialog.vue', () => ({
    default: {
        name: 'ModelFormDialog',
        template: '<section data-testid="model-form-dialog" />',
    },
}));

vi.mock('@/app/api/models/metadata', () => ({
    updateModelMetadata: vi.fn(),
}));

function createProvider(overrides: Partial<Provider> = {}): Provider {
    return {
        id: 1,
        name: 'Very Long Provider Name That Should Wrap Instead Of Squeezing Controls',
        driver: 'openai',
        api_endpoint: 'https://very-long-provider.example.com/openai-compatible/v1',
        api_key: '',
        config_json: null,
        logo: 'openai.svg',
        enabled: 1,
        is_builtin: 0,
        created_at: '2026-05-22T00:00:00.000Z',
        updated_at: '2026-05-22T00:00:00.000Z',
        ...overrides,
    };
}

function createModel(overrides: Partial<Model> = {}): Model {
    return {
        id: 1,
        provider_id: 1,
        model_id: 'provider-family/extremely-long-model-name-with-many-segments-2026-preview',
        name: 'Extremely Long Model Name With Many Segments 2026 Preview',
        is_default: 0,
        last_used_at: null,
        attachment: 0,
        modalities: null,
        open_weights: 0,
        reasoning: 0,
        reasoning_options: null,
        release_date: null,
        temperature: 1,
        tool_call: 1,
        knowledge: null,
        context_limit: null,
        output_limit: null,
        is_custom_metadata: 0,
        upstream_metadata: null,
        created_at: '2026-05-22T00:00:00.000Z',
        updated_at: '2026-05-22T00:00:00.000Z',
        ...overrides,
    };
}

describe('user reads the provider and model settings', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        setLocale('zh-CN');
    });

    it('user sees an English add action after the providers when opening the list', () => {
        setLocale('en-US');

        const wrapper = mount(ProviderList, {
            props: {
                providers: [createProvider({ is_builtin: 1 })],
                selectedProviderId: 1,
                defaultModelProviderIds: new Set([1]),
            },
        });

        expect(wrapper.text()).toContain('Add provider');
        expect(wrapper.text()).toContain('Default');
        expect(wrapper.text()).not.toContain('大模型服务');

        const addButton = wrapper.get('[data-testid="settings-add-custom-provider-button"]');
        const providerRow = wrapper.get('.provider-card');
        expect(addButton.element.tagName).toBe('BUTTON');
        expect(addButton.text()).toBe('Add provider');
        expect(providerRow.element.nextElementSibling).toBe(addButton.element);
        expect(addButton.element.parentElement?.lastElementChild).toBe(addButton.element);
    });

    it('user can add a provider when filtering leaves no matching providers', async () => {
        const wrapper = mount(ProviderList, {
            props: {
                providers: [createProvider({ name: 'OpenAI' })],
                selectedProviderId: 1,
                defaultModelProviderIds: new Set<number>(),
            },
        });

        await wrapper.get('input').setValue('no matching provider');

        expect(wrapper.find('.provider-card').exists()).toBe(false);
        const addButton = wrapper.get('[data-testid="settings-add-custom-provider-button"]');
        expect(addButton.text()).toBe('添加供应商');
        await addButton.trigger('click');
        expect(wrapper.emitted('add-custom')).toEqual([[]]);
    });

    it('user sees model list labels, placeholders, empty state, and refresh title in English', () => {
        setLocale('en-US');

        const wrapper = mount(ModelList, {
            props: {
                providerId: 1,
                models: [createModel()],
                defaultModelId: null,
                provider: createProvider(),
                refreshing: false,
            },
        });

        expect(wrapper.text()).toContain('Model list');
        expect(wrapper.get('input[type="text"]').attributes('placeholder')).toBe(
            'Search 1 model...'
        );
        const refresh = wrapper.get('button[aria-label="Refresh model list from provider"]');
        expect(refresh.attributes('aria-label')).toBe('Refresh model list from provider');
        expect(refresh.attributes('aria-description')).toBeUndefined();
        expect(refresh.attributes('title')).toBeUndefined();
        expect(refresh.attributes('data-tooltip-state')).toBeUndefined();
        expect(wrapper.get('[data-testid="settings-model-add"]').attributes('aria-label')).toBe(
            'Add model'
        );
        expect(wrapper.text()).not.toContain('模型列表');
    });

    it('user sees model refresh validation in English', () => {
        setLocale('en-US');

        const wrapper = mount(ModelList, {
            props: {
                providerId: 1,
                models: [],
                defaultModelId: null,
                provider: createProvider({ api_endpoint: '' }),
                refreshing: false,
            },
        });

        wrapper.get('button').trigger('click');

        expect(alertWarningMock).toHaveBeenCalledWith('Configure the API URL first');
    });

    it('user pins the default group and model without remounting collapsed groups', async () => {
        const models = [
            createModel({ id: 1, model_id: 'gpt-5-mini', name: 'GPT 5 Mini', is_default: 1 }),
            createModel({ id: 2, model_id: 'gpt-5', name: 'GPT 5' }),
            createModel({ id: 3, model_id: 'claude-sonnet-4', name: 'Claude Sonnet 4' }),
            createModel({ id: 4, model_id: 'claude-opus-4', name: 'Claude Opus 4' }),
            createModel({ id: 5, model_id: 'llama-4', name: 'Llama 4' }),
        ];
        const wrapper = mount(ModelList, {
            props: {
                providerId: 1,
                models,
                defaultModelId: 1,
                provider: createProvider(),
            },
        });
        const groups = wrapper.findAll('.model-group');
        const scrollIntoView = vi.fn();
        wrapper.element.scrollIntoView = scrollIntoView;
        const collapsedGroup = groups.find((group) => group.text().includes('GPT 5 Mini'))!;
        const nextDefaultGroup = groups.find((group) => group.text().includes('Claude Sonnet 4'))!;
        expect(groups[0]?.element).toBe(collapsedGroup.element);
        expect(groups[0]?.get('h4').text()).toBe('GPT 5 Mini');
        await collapsedGroup.get('button[aria-expanded]').trigger('click');

        const newDefaultCard = nextDefaultGroup
            .findAll('.settings-card')
            .find((card) => card.text().includes('Claude Sonnet 4'))!;
        await newDefaultCard
            .findAll('button')
            .find((button) => button.text() === '设为默认')!
            .trigger('click');
        expect(wrapper.emitted('set-default')).toEqual([[3]]);
        expect(scrollIntoView).not.toHaveBeenCalled();

        await wrapper.setProps({
            defaultModelId: 3,
            models: models.map((model) => ({ ...model, is_default: model.id === 3 ? 1 : 0 })),
        });

        const updatedGroups = wrapper.findAll('.model-group');
        expect(updatedGroups.map((group) => group.element)).toEqual(
            [nextDefaultGroup, collapsedGroup, groups[2]!].map((group) => group.element)
        );
        expect(updatedGroups[0]?.get('h4').text()).toBe('Claude Sonnet 4');
        expect(collapsedGroup.get('button[aria-expanded]').attributes('aria-expanded')).toBe(
            'false'
        );
        expect(newDefaultCard.find('[data-testid="default-model-badge"]').exists()).toBe(true);
        expect(scrollIntoView).not.toHaveBeenCalled();

        wrapper.vm.scrollToDefaultModel(3);
        expect(scrollIntoView).toHaveBeenCalledWith({
            behavior: 'smooth',
            block: 'start',
            inline: 'nearest',
        });

        await wrapper.setProps({ defaultModelId: 4 });
        expect(wrapper.findAll('.model-group')[0]?.element).toBe(nextDefaultGroup.element);
        expect(nextDefaultGroup.get('h4').text()).toBe('Claude Opus 4');

        scrollIntoView.mockClear();
        await wrapper.get('input[type="text"]').setValue('llama');
        wrapper.vm.scrollToDefaultModel(4);
        expect(scrollIntoView).not.toHaveBeenCalled();
        wrapper.unmount();
    });

    it('user sees add-provider dialog labels, validation, and preview in English', async () => {
        setLocale('en-US');

        const wrapper = mount(ProviderFormDialog, { props: { mode: 'create' } });

        expect(wrapper.text()).toContain('Add custom provider');
        expect(wrapper.text()).toContain('Provider name *');
        expect(wrapper.text()).toContain('Provider type *');
        expect(wrapper.get('input').attributes('placeholder')).toBe('My custom provider');

        await wrapper
            .findAll('button')
            .find((button) => button.text() === 'Create')!
            .trigger('click');

        expect(alertErrorMock).toHaveBeenCalledWith('Enter provider name and request URL');
        expect(wrapper.text()).not.toContain('服务商名称');
    });

    it('user sees edit-provider dialog labels, placeholder, validation, and preview in English', async () => {
        setLocale('en-US');

        const wrapper = mount(ProviderFormDialog, {
            props: {
                mode: 'edit',
                provider: createProvider({ name: '   ' }),
            },
        });

        expect(wrapper.text()).toContain('Edit provider');
        expect(wrapper.text()).toContain('Provider name *');
        expect(wrapper.text()).toContain('Provider type *');
        await vi.waitFor(() => expect(wrapper.text()).toContain('Base URL preview:'));
        expect(wrapper.get('input').attributes('placeholder')).toBe('My custom provider');
        expect(wrapper.text()).toContain('Save');
        expect(wrapper.text()).toContain('Cancel');

        await wrapper.findAll('button')[0]?.trigger('click');

        expect(alertErrorMock).toHaveBeenCalledWith('Enter provider name');
        expect(wrapper.text()).not.toContain('编辑服务商');
        expect(wrapper.text()).not.toContain('我的自定义服务商');
    });

    it('user sees provider configuration copy in English and allows long API previews to break', async () => {
        setLocale('en-US');

        const wrapper = mount(ProviderConfig, {
            props: {
                provider: createProvider(),
            },
        });

        expect(wrapper.text()).toContain('Provider configuration');
        await vi.waitFor(() => expect(wrapper.text()).toContain('Base URL preview:'));
        expect(wrapper.find('p').classes()).toContain('break-all');
        expect(wrapper.text()).not.toContain('服务商配置');
    });

    it('user sees the Responses address for built-in Magpie and the compatible address after its identity changes', async () => {
        const provider = createProvider({
            name: 'Magpie',
            driver: 'openai-compatible',
            is_builtin: 1,
            api_endpoint: 'https://magpie.fixture.invalid/custom/v1',
        });
        const wrapper = mount(ProviderConfig, { props: { provider } });
        try {
            expect(wrapper.text()).toContain('https://magpie.fixture.invalid/custom/v1/responses');

            await wrapper.findAll('input')[0]!.setValue('https');
            expect(wrapper.text()).toContain('https/v1/responses');

            await wrapper.findAll('input')[0]!.setValue(provider.api_endpoint);
            await wrapper.setProps({ provider: { ...provider, is_builtin: 0 } });

            expect(wrapper.text()).toContain(
                'https://magpie.fixture.invalid/custom/v1/chat/completions'
            );
        } finally {
            wrapper.unmount();
        }
    });

    it('user gets one edit attempt and the final endpoint after successive changes', async () => {
        vi.useFakeTimers();
        const wrapper = mount(ProviderConfig, {
            props: {
                provider: createProvider(),
            },
        });
        const endpoint = wrapper.findAll('input')[0]!;

        await endpoint.setValue('https://new.example.com');
        expect(wrapper.emitted('edit-start')).toHaveLength(1);

        await endpoint.setValue('https://newer.example.com');
        expect(wrapper.emitted('edit-start')).toHaveLength(1);

        await vi.advanceTimersByTimeAsync(800);
        expect(wrapper.emitted('update')?.[0]?.[0]).toMatchObject({
            api_endpoint: 'https://newer.example.com',
        });

        wrapper.unmount();
        vi.useRealTimers();
    });

    it('user does not let the global DOM localizer rewrite dynamic provider payload text', () => {
        setLocale('en-US');

        const wrapper = mount(ProviderList, {
            props: {
                providers: [createProvider({ name: '服务商', is_builtin: 1 })],
                selectedProviderId: 1,
                defaultModelProviderIds: new Set([1]),
            },
            attachTo: document.body,
        });

        expect(wrapper.text()).toContain('Default');
        expect(wrapper.get('.provider-card h3').text()).toBe('服务商');
        expect(wrapper.get('.provider-card h3').attributes('data-no-i18n')).toBe('true');

        wrapper.unmount();
    });
});
