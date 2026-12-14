import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setLocale } from '@/i18n';
import ModelDropdownPopup from '@/views/SearchView/components/ModelDropdownPopup/index.vue';
import type { ModelDropdownData } from '@/views/SearchView/types';

const alertError = vi.hoisted(() => vi.fn());
vi.mock('@/composables/useAlert', () => ({ useAlert: () => ({ error: alertError }) }));

const data = {
    permissionMode: 'ask',
    activeModelId: 'gpt-6',
    activeProviderId: 1,
    selectedModelId: '',
    selectedProviderId: null,
    searchQuery: '',
    toggleShortcut: 'Mod+M',
    speedMode: 'standard',
    reasoningLevel: 'high',
    models: [
        {
            id: 10,
            modelId: 'gpt-6',
            name: 'GPT-6',
            providerId: 1,
            providerName: 'OpenAI',
            providerDriver: 'openai',
            providerLogo: 'openai.png',
            speedModes: ['standard', 'fast'],
            reasoning: 1,
            reasoningLevels: ['low', 'medium', 'high', 'max'],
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
            providerDriver: 'anthropic',
            providerLogo: 'anthropic.png',
            reasoning: 1,
            reasoningLevels: ['low', 'high'],
            tool_call: 1,
            modalities: null,
            attachment: 1,
            open_weights: 0,
        },
        {
            id: 30,
            modelId: 'plain',
            name: 'Plain model',
            providerId: 2,
            providerName: 'Anthropic',
            providerLogo: 'anthropic.png',
            reasoning: 0,
            reasoningLevels: [],
            tool_call: 0,
            modalities: null,
            attachment: 0,
            open_weights: 0,
        },
    ],
} satisfies ModelDropdownData;

const wrappers: ReturnType<typeof mount>[] = [];

function renderPicker(
    onModelSelect = vi.fn().mockResolvedValue(undefined),
    pickerData: ModelDropdownData = data,
    onPermissionModeSelect = vi.fn().mockResolvedValue(undefined)
) {
    const wrapper = mount(ModelDropdownPopup, {
        attachTo: document.body,
        props: { data: pickerData, onModelSelect, onPermissionModeSelect },
    });
    wrappers.push(wrapper);
    return { wrapper, onModelSelect, onPermissionModeSelect };
}

function mockRowBounds(element: Element, width = 100) {
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
        x: 0,
        y: 0,
        width,
        height: 32,
        top: 0,
        right: width,
        bottom: 32,
        left: 0,
        toJSON: () => ({}),
    } as DOMRect);
}

beforeEach(() => {
    setLocale('en-US');
    alertError.mockClear();
    Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => wrappers.splice(0).forEach((wrapper) => wrapper.unmount()));

describe('given models with different reasoning and speed capabilities', () => {
    it('user clicks an effort position on a model row and selects both together', async () => {
        const { wrapper, onModelSelect } = renderPicker();
        await wrapper.get('[data-provider-index="2"]').trigger('click');
        const row = wrapper.get('[data-model-id="20"]');
        mockRowBounds(row.element);

        await row.trigger('click', { clientX: 10 });
        await flushPromises();

        expect(onModelSelect).toHaveBeenCalledWith(20, 'low');
        expect(wrapper.emitted('close')).toHaveLength(1);
    });

    it('user sees the active effort on each slider and can select a model without one', async () => {
        const { wrapper } = renderPicker();

        expect(
            wrapper.get('[data-model-id="10"] [role="slider"]').attributes('aria-valuetext')
        ).toBe('High');
        await wrapper.get('[data-provider-index="2"]').trigger('click');
        expect(wrapper.get('[data-model-id="30"][role="option"]').text()).toContain('Plain model');
        expect(wrapper.get('[data-speed-toggle]').attributes('disabled')).toBeDefined();
    });

    it('user changes effort with arrow keys and selects without a pointer', async () => {
        const { wrapper, onModelSelect } = renderPicker();
        const search = wrapper.get('input');
        await search.setValue('sonnet');
        await search.trigger('keydown', { key: 'ArrowRight' });
        const slider = wrapper.get('[data-model-id="20"] [role="slider"]');

        expect(document.activeElement).toBe(slider.element);
        await slider.trigger('keydown', { key: 'ArrowLeft' });
        expect(slider.attributes('aria-valuetext')).toBe('Low');
        expect(onModelSelect).not.toHaveBeenCalled();

        await slider.trigger('keydown', { key: 'Enter' });
        await flushPromises();

        expect(onModelSelect).toHaveBeenCalledWith(20, 'low');
        expect(wrapper.emitted('close')).toHaveLength(1);
    });

    it('user toggles Fast with the lightning control and applies it to the highlighted model', async () => {
        const { wrapper, onModelSelect } = renderPicker();
        const toggle = wrapper.get('[data-speed-toggle]');

        expect(toggle.attributes('aria-pressed')).toBe('false');
        await toggle.trigger('click');
        await flushPromises();

        expect(onModelSelect).toHaveBeenCalledWith(10, 'high', false, 'fast');
        expect(wrapper.emitted('close')).toBeUndefined();
    });

    it('user passes other models on the way to the speed control then toggles only the selected model', async () => {
        const { wrapper, onModelSelect } = renderPicker(vi.fn(), {
            ...data,
            speedMode: 'fast',
            models: data.models.map((model) => ({
                ...model,
                providerId: 1,
                speedModes: model.id === 30 ? ['standard'] : ['standard', 'fast'],
            })),
        });
        await wrapper.get('[data-model-id="20"]').trigger('pointermove');
        expect(wrapper.findAll('[data-fast]')).toHaveLength(1);
        await wrapper.get('[data-model-id="30"]').trigger('pointermove');
        await wrapper.get('[data-speed-toggle]').trigger('click');
        expect(onModelSelect).toHaveBeenCalledExactlyOnceWith(10, 'high', false, 'standard');
    });

    it('user toggles Fast off with F and returns to Standard', async () => {
        const { wrapper, onModelSelect } = renderPicker(vi.fn().mockResolvedValue(undefined), {
            ...data,
            speedMode: 'fast',
        });

        await wrapper.get('[data-model-id="10"] [role="slider"]').trigger('keydown', { key: 'f' });
        await flushPromises();

        expect(onModelSelect).toHaveBeenCalledWith(10, 'high', false, 'standard');
        expect(wrapper.emitted('close')).toBeUndefined();
    });

    it('user drags from the name diagonally and applies effort and Fast together on release', async () => {
        const { wrapper, onModelSelect } = renderPicker();
        const row = wrapper.get('[data-model-id="10"]');
        mockRowBounds(row.element);
        await row.trigger('pointerdown', { clientX: 15, clientY: 16, button: 0 });
        await row.trigger('pointermove', { clientX: 50, clientY: -30 });
        expect(wrapper.get('[data-current-model-settings]').text()).toContain('Max');
        expect(wrapper.get('[data-current-model-settings]').text()).toContain('Fast');
        expect(onModelSelect).not.toHaveBeenCalled();
        await row.trigger('pointerup', { clientX: 50, clientY: -30 });
        await flushPromises();
        expect(onModelSelect).toHaveBeenCalledExactlyOnceWith(10, 'max', false, 'fast');
        expect(wrapper.find('[data-current-model-settings]').exists()).toBe(false);
    });

    it('user flicks down anywhere on a Fast row then keeps the same effort at Standard', async () => {
        const { wrapper, onModelSelect } = renderPicker(vi.fn(), { ...data, speedMode: 'fast' });
        const row = wrapper.get('[data-model-id="10"]');
        mockRowBounds(row.element);
        await row.trigger('pointerdown', { clientX: 10, clientY: 10, button: 0 });
        await row.trigger('pointermove', { clientX: 10, clientY: 50 });
        await row.trigger('pointerup', { clientX: 10, clientY: 50 });
        expect(onModelSelect).toHaveBeenCalledExactlyOnceWith(10, 'high', false, 'standard');
    });

    it('user cancels a drag then sees the saved effort without making a selection', async () => {
        const { wrapper, onModelSelect } = renderPicker();
        const row = wrapper.get('[data-model-id="10"]');
        mockRowBounds(row.element);
        await row.trigger('pointerdown', { clientX: 60, clientY: 16, button: 0 });
        await row.trigger('pointermove', { clientX: 5, clientY: 16 });
        expect(row.get('[role="slider"]').attributes('aria-valuetext')).toBe('Low');
        await row.trigger('pointercancel');
        expect(row.get('[role="slider"]').attributes('aria-valuetext')).toBe('High');
        expect(onModelSelect).not.toHaveBeenCalled();
    });

    it('user bookmarks a model and finds it in Favorites without changing the session model', async () => {
        const { wrapper, onModelSelect } = renderPicker();
        const save = vi.fn();
        await wrapper.setProps({ onFavoritesChange: save });
        await wrapper.get('[data-favorite-model="10"]').trigger('click');
        expect(save).toHaveBeenCalledWith([10]);
        await wrapper.setProps({ data: { ...data, favoriteModelIds: [10] } });
        await wrapper.get('[data-provider-index="favorites"]').trigger('click');
        expect(wrapper.get('[data-model-id="10"]').text()).toContain('GPT-6');
        expect(wrapper.get('[data-favorite-model="10"]').attributes('aria-pressed')).toBe('true');
        expect(onModelSelect).not.toHaveBeenCalled();
    });

    it('user sees icon-only controls and can identify Fast and the current session permission', () => {
        const { wrapper } = renderPicker();
        const speed = wrapper.get('[data-speed-toggle]');
        const permission = wrapper.get('[data-permission-mode-trigger]');

        expect(speed.text()).toBe('');
        expect(speed.attributes('aria-label')).toBe('Fast');
        expect(permission.text()).toBe('');
        expect(permission.attributes('aria-label')).toContain('Permissions');
        expect(permission.attributes('aria-label')).toContain('Needs approval');
    });

    it('user changes the session permission from a compact list without leaving the picker', async () => {
        const { wrapper, onPermissionModeSelect } = renderPicker();

        await wrapper.get('[data-testid="model-picker-permission-mode"]').trigger('click');
        await flushPromises();
        expect(wrapper.findAll('[role="menuitemradio"]').map((option) => option.text())).toEqual([
            'Needs approval',
            'Accept edits',
            'Automatic',
            'Full access',
        ]);
        document.querySelector<HTMLElement>('[data-permission-mode="full-access"]')?.click();
        await flushPromises();

        expect(onPermissionModeSelect).toHaveBeenCalledWith('full-access');
        expect(wrapper.emitted('close')).toBeUndefined();
    });

    it('user given an open permission menu when pressing Escape before focus leaves the trigger then closes only the menu', async () => {
        const { wrapper, onPermissionModeSelect } = renderPicker();
        const trigger = wrapper.get('[data-permission-mode-trigger]');
        await trigger.trigger('keydown', { key: 'Enter' });
        await flushPromises();
        expect(trigger.attributes('aria-expanded')).toBe('true');

        await trigger.trigger('keydown', { key: 'Escape' });
        await flushPromises();
        expect(wrapper.emitted('close')).toBeUndefined();
        expect(trigger.attributes('aria-expanded')).toBe('false');
        expect(onPermissionModeSelect).not.toHaveBeenCalled();

        await trigger.trigger('keydown', { key: 'Escape' });
        expect(wrapper.emitted('close')).toHaveLength(1);
    });

    it('user types f and p in search without changing speed or opening permissions', async () => {
        const { wrapper, onModelSelect } = renderPicker();
        const search = wrapper.get('input');
        await search.trigger('keydown', { key: 'f' });
        await search.trigger('keydown', { key: 'p' });
        await search.trigger('keydown', { key: 'p', isComposing: true, altKey: true });
        await flushPromises();

        expect(onModelSelect).not.toHaveBeenCalled();
        expect(wrapper.find('[data-permission-mode-options]').exists()).toBe(false);
    });

    it('user switches Fast from search with the shortcut and keeps the query and focus', async () => {
        const { wrapper, onModelSelect } = renderPicker();
        const search = wrapper.get('input');
        search.element.focus();
        await search.setValue('GPT');
        await search.trigger('keydown', { key: 'f', altKey: true });
        await flushPromises();
        await search.trigger('keydown', { key: 'f', altKey: true, repeat: true });

        expect(onModelSelect).toHaveBeenCalledExactlyOnceWith(10, 'high', false, 'fast');
        expect(document.activeElement).toBe(search.element);
        expect(search.element.value).toBe('GPT');
        expect(wrapper.emitted('close')).toBeUndefined();
    });

    it('user opens permissions with P on a model without applying a mode or selecting it', async () => {
        const { wrapper, onModelSelect, onPermissionModeSelect } = renderPicker();
        await wrapper.get('[data-model-id="10"] [role="slider"]').trigger('keydown', { key: 'p' });
        await flushPromises();

        expect(wrapper.get('[data-permission-mode="ask"]').attributes('aria-checked')).toBe('true');
        expect(onPermissionModeSelect).not.toHaveBeenCalled();
        expect(onModelSelect).not.toHaveBeenCalled();
        expect(wrapper.emitted('close')).toBeUndefined();
    });

    it('user keeps configured shortcuts when they overlap speed and permissions', async () => {
        const { wrapper, onModelSelect } = renderPicker(vi.fn(), {
            ...data,
            reservedShortcuts: ['Alt+F', 'Alt+P'],
        });
        const search = wrapper.get('input');
        await search.trigger('keydown', { key: 'f', altKey: true });
        await search.trigger('keydown', { key: 'p', altKey: true });
        await flushPromises();

        expect(onModelSelect).not.toHaveBeenCalled();
        expect(wrapper.find('[data-permission-mode-options]').exists()).toBe(false);
    });

    it('user cannot enable Fast with a shortcut for a model that lacks it', async () => {
        const { wrapper, onModelSelect } = renderPicker();
        await wrapper.get('input').setValue('sonnet');
        await wrapper.get('input').trigger('keydown', { key: 'f', altKey: true });
        await flushPromises();

        expect(onModelSelect).not.toHaveBeenCalled();
        expect(wrapper.get('[data-speed-toggle]').attributes('disabled')).toBeDefined();
    });

    it('user keeps the picker open when model selection fails and can retry', async () => {
        const onModelSelect = vi
            .fn()
            .mockRejectedValueOnce(new Error('Model unavailable'))
            .mockResolvedValue(undefined);
        const { wrapper } = renderPicker(onModelSelect);

        await wrapper.get('[data-provider-index="2"]').trigger('click');
        await wrapper.get('[data-model-id="30"][role="option"]').trigger('click');
        await flushPromises();
        expect(alertError).toHaveBeenCalledWith('Could not complete. Please try again.');
        expect(wrapper.find('[role="alert"]').exists()).toBe(false);
        expect(wrapper.emitted('close')).toBeUndefined();

        await wrapper.get('[data-model-id="30"][role="option"]').trigger('click');
        await flushPromises();
        expect(wrapper.emitted('close')).toHaveLength(1);
    });

    it('user filters providers with arrow keys and keeps the active model in the list', async () => {
        const { wrapper } = renderPicker();
        const firstProvider = wrapper.get('[data-provider-index="1"]');

        (firstProvider.element as HTMLElement).focus();
        await firstProvider.trigger('keydown', { key: 'ArrowDown' });
        await flushPromises();

        expect(document.activeElement?.getAttribute('data-provider-index')).toBe('2');
        expect(wrapper.findAll('[data-model-id]')).toHaveLength(2);
        expect(wrapper.get('[data-provider-index="2"]').attributes('aria-pressed')).toBe('true');
    });

    it('user chooses a visible model with its displayed numeric shortcut', async () => {
        const { wrapper, onModelSelect } = renderPicker();

        await wrapper.get('input').setValue('sonnet');
        expect(wrapper.get('[data-model-id="20"]').text()).toContain('Ctrl+1');
        await wrapper.get('input').trigger('keydown', { key: '1', ctrlKey: true });
        await flushPromises();

        expect(onModelSelect).toHaveBeenCalledWith(20, 'high');
        expect(wrapper.emitted('close')).toHaveLength(1);
    });

    it('user uses the configured shortcut to close the picker', () => {
        const { wrapper } = renderPicker(vi.fn(), { ...data, toggleShortcut: 'Alt+M' });
        const handleKeyDown = (
            wrapper.vm as unknown as { handleKeyDown: (event: KeyboardEvent) => void }
        ).handleKeyDown;

        handleKeyDown(new KeyboardEvent('keydown', { key: 'm', altKey: true }));

        expect(wrapper.emitted('close')).toHaveLength(1);
    });
});
