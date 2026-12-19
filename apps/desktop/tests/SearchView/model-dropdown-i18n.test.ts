import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { setLocale } from '@/i18n';
import ModelDropdownPopup from '@/views/SearchView/components/ModelDropdownPopup/index.vue';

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
        props: ['modelId', 'name', 'size'],
        template: '<span data-testid="model-logo">{{ name }}</span>',
    },
}));

vi.mock('@components/ModelCapabilityTags.vue', () => ({
    default: {
        name: 'ModelCapabilityTags',
        props: ['model', 'size'],
        template: '<span data-testid="capability-tags" />',
    },
}));

vi.mock('@services/NativeService', () => ({
    native: {
        window: {
            openSettingsWindow: vi.fn(),
        },
    },
}));

describe('user opens the model picker', () => {
    beforeEach(() => {
        setLocale('zh-CN');
    });

    it('user opens the English picker and sees the selected model and short search prompt', () => {
        setLocale('en-US');

        const wrapper = mount(ModelDropdownPopup, {
            props: {
                data: {
                    permissionMode: 'ask',
                    speedMode: 'standard',
                    toggleShortcut: 'Mod+M',
                    activeModelId: 'gpt-4o',
                    activeProviderId: 1,
                    selectedModelId: 'gpt-4o',
                    selectedProviderId: 1,
                    searchQuery: '',
                    models: [
                        {
                            id: 10,
                            modelId: 'gpt-4o',
                            name: 'GPT-4o',
                            providerId: 1,
                            providerName: 'OpenAI',
                            reasoning: 0,
                            tool_call: 1,
                            modalities: null,
                            attachment: 1,
                            open_weights: 0,
                        },
                    ],
                },
            },
        });

        expect(wrapper.get('input').attributes('placeholder')).toBe('Search models...');
        expect(wrapper.get('[data-provider-index="1"]').attributes('aria-label')).toBe('OpenAI');
        expect(wrapper.get('[role="option"]').attributes('aria-selected')).toBe('true');
        expect(wrapper.get('[role="option"]').text()).toContain('GPT-4o');
    });

    it('user given a Chinese picker when adjusting effort or changing language then sees the same English levels', async () => {
        const wrapper = mount(ModelDropdownPopup, {
            props: {
                data: {
                    permissionMode: 'ask',
                    speedMode: 'standard',
                    toggleShortcut: 'Mod+M',
                    activeModelId: 'gpt-4o',
                    activeProviderId: 1,
                    selectedModelId: 'gpt-4o',
                    selectedProviderId: 1,
                    searchQuery: '',
                    reasoningLevel: 'high',
                    models: [
                        {
                            id: 10,
                            modelId: 'gpt-4o',
                            name: 'GPT-4o',
                            providerId: 1,
                            providerName: 'OpenAI',
                            reasoning: 1,
                            reasoningLevels: ['low', 'high', 'xhigh', 'max'],
                            tool_call: 1,
                            modalities: null,
                            attachment: 1,
                            open_weights: 0,
                        },
                    ],
                },
            },
        });

        const slider = wrapper.get('[role="slider"]');
        expect(slider.attributes('aria-label')).toBe('GPT-4o 思考深度');
        expect(slider.attributes('aria-valuetext')).toBe('High');
        expect(wrapper.get('[data-model-id="10"]').text()).toContain('High');
        await slider.trigger('keydown', { key: 'ArrowRight' });
        expect(slider.attributes('aria-valuetext')).toBe('Extra High');
        expect(wrapper.get('[data-current-reasoning-level]').text()).toBe('Extra High');
        setLocale('en-US');
        await wrapper.vm.$nextTick();
        expect(slider.attributes('aria-label')).toBe('GPT-4o Reasoning depth');
        expect(slider.attributes('aria-valuetext')).toBe('Extra High');
        expect(wrapper.get('[data-model-id="10"]').text()).toContain('Extra High');
    });

    it('user finds Settings when no models are available', () => {
        setLocale('en-US');

        const wrapper = mount(ModelDropdownPopup, {
            props: {
                data: {
                    permissionMode: 'ask',
                    speedMode: 'standard',
                    toggleShortcut: 'Mod+M',
                    activeModelId: '',
                    activeProviderId: null,
                    selectedModelId: '',
                    selectedProviderId: null,
                    searchQuery: '',
                    models: [],
                },
            },
        });

        const normalizedText = wrapper.text().replace(/\s+/g, ' ').trim();
        expect(normalizedText).toContain('No available models yet');
        expect(normalizedText).toContain('Settings');
    });

    it('user sees only usable close guidance when no models are available', () => {
        setLocale('en-US');

        const wrapper = mount(ModelDropdownPopup, {
            props: {
                data: {
                    permissionMode: 'ask',
                    speedMode: 'standard',
                    toggleShortcut: 'Mod+M',
                    activeModelId: '',
                    activeProviderId: null,
                    selectedModelId: '',
                    selectedProviderId: null,
                    searchQuery: '',
                    models: [],
                },
            },
        });

        expect(wrapper.get('[data-keyboard-hints]').text()).toContain('Esc');
        expect(wrapper.get('[data-keyboard-hints]').text()).toContain('Close');
        expect(wrapper.find('[data-keyboard-hint="providers"]').exists()).toBe(false);
        expect(wrapper.find('[data-keyboard-hint="models"]').exists()).toBe(false);
        expect(wrapper.find('[data-keyboard-hint="effort"]').exists()).toBe(false);
        expect(wrapper.find('[data-keyboard-hint="select"]').exists()).toBe(false);
    });

    it('user given models when viewing shortcuts then sees balanced navigation and action rows', () => {
        setLocale('en-US');

        const wrapper = mount(ModelDropdownPopup, {
            props: {
                data: {
                    permissionMode: 'ask',
                    speedMode: 'standard',
                    toggleShortcut: 'Mod+M',
                    activeModelId: 'gpt-4o',
                    activeProviderId: 1,
                    selectedModelId: 'gpt-4o',
                    selectedProviderId: 1,
                    searchQuery: '',
                    models: [
                        {
                            id: 10,
                            modelId: 'gpt-4o',
                            name: 'GPT-4o',
                            providerId: 1,
                            providerName: 'OpenAI',
                            reasoning: 1,
                            reasoningLevels: ['low', 'high'],
                            tool_call: 1,
                            modalities: null,
                            attachment: 1,
                            open_weights: 0,
                        },
                        {
                            id: 20,
                            modelId: 'claude-sonnet',
                            name: 'Claude Sonnet',
                            providerId: 2,
                            providerName: 'Anthropic',
                            reasoning: 0,
                            tool_call: 1,
                            modalities: null,
                            attachment: 1,
                            open_weights: 0,
                        },
                    ],
                },
            },
        });

        expect(wrapper.get('[data-keyboard-hint="providers"]').text()).toContain('Tab');
        expect(wrapper.get('[data-keyboard-hint="models"]').text()).toContain('↑');
        expect(wrapper.get('[data-keyboard-hint="models"]').text()).toContain('↓');
        expect(wrapper.get('[data-keyboard-hint="effort"]').text()).toContain('←');
        expect(wrapper.get('[data-keyboard-hint="effort"]').text()).toContain('→');
        expect(wrapper.get('[data-keyboard-hint="select"]').text()).toContain('Enter');
        expect(wrapper.get('[data-keyboard-hint="close"]').text()).toContain('Esc');
        expect(wrapper.get('[data-keyboard-hints]').classes()).toContain('bg-search-footer');
        const hintRows = wrapper.findAll('[data-keyboard-hint-row]');
        expect(hintRows).toHaveLength(2);
        expect(hintRows[0]!.classes()).toContain('grid-cols-3');
        expect(hintRows[1]!.classes()).toContain('grid-cols-2');
        expect(hintRows[0]!.findAll('[data-keyboard-hint]')).toHaveLength(3);
        expect(hintRows[1]!.findAll('[data-keyboard-hint]')).toHaveLength(2);
        expect(wrapper.findAll('[data-keyboard-hint] [data-slot="result-shortcut"]')).toHaveLength(
            5
        );
        const closeHint = wrapper.get('[data-keyboard-hint="close"] [data-slot="result-shortcut"]');
        expect(closeHint.classes()).toContain('text-search-control');
        expect(closeHint.get('[data-slot="keycap"]').classes()).toContain('bg-keycap');
    });

    it('user uses the configured toggle shortcut and ignores the old default', () => {
        const wrapper = mount(ModelDropdownPopup, {
            props: {
                data: {
                    permissionMode: 'ask',
                    speedMode: 'standard',
                    activeModelId: '',
                    activeProviderId: null,
                    selectedModelId: '',
                    selectedProviderId: null,
                    searchQuery: '',
                    toggleShortcut: 'Alt+M',
                    models: [],
                },
            },
        });
        const handleKeyDown = (
            wrapper.vm as unknown as { handleKeyDown: (event: KeyboardEvent) => void }
        ).handleKeyDown;

        handleKeyDown(new KeyboardEvent('keydown', { key: 'm', ctrlKey: true }));
        expect(wrapper.emitted('close')).toBeUndefined();

        handleKeyDown(new KeyboardEvent('keydown', { key: 'm', altKey: true }));
        expect(wrapper.emitted('close')).toHaveLength(1);
    });

    it('user does not close from the old toggle shortcut when the shortcut is disabled', () => {
        const wrapper = mount(ModelDropdownPopup, {
            props: {
                data: {
                    permissionMode: 'ask',
                    speedMode: 'standard',
                    activeModelId: '',
                    activeProviderId: null,
                    selectedModelId: '',
                    selectedProviderId: null,
                    searchQuery: '',
                    toggleShortcut: null,
                    models: [],
                },
            },
        });
        const handleKeyDown = (
            wrapper.vm as unknown as { handleKeyDown: (event: KeyboardEvent) => void }
        ).handleKeyDown;

        handleKeyDown(new KeyboardEvent('keydown', { key: 'm', ctrlKey: true }));

        expect(wrapper.emitted('close')).toBeUndefined();
    });
});
