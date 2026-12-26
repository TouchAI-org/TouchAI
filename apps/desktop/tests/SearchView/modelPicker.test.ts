import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { searchWindowApiKey } from '@/app/api/windows/presentation';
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
    onPermissionModeSelect = vi.fn().mockResolvedValue(undefined),
    openSettingsWindow = vi.fn().mockResolvedValue(undefined)
) {
    const onSpeedModeSelect = vi.fn().mockResolvedValue(undefined);
    const wrapper = mount(ModelDropdownPopup, {
        attachTo: document.body,
        props: { data: pickerData, onModelSelect, onPermissionModeSelect, onSpeedModeSelect },
        global: {
            provide: {
                [searchWindowApiKey as symbol]: { openSettingsWindow },
            },
        },
    });
    wrappers.push(wrapper);
    return {
        wrapper,
        onModelSelect,
        onPermissionModeSelect,
        onSpeedModeSelect,
        openSettingsWindow,
    };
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

describe('given model picker configuration shortcuts', () => {
    it('user given a focused editor when pressing Ctrl+S then bookmarks the highlighted model without moving focus', async () => {
        const { wrapper, onModelSelect } = renderPicker();
        const onFavoritesChange = vi.fn().mockResolvedValue(undefined);
        await wrapper.setProps({ onFavoritesChange });
        const search = wrapper.get('input');
        search.element.focus();

        await search.trigger('keydown', { key: 's', ctrlKey: true });
        await flushPromises();

        expect(onFavoritesChange).toHaveBeenCalledExactlyOnceWith([10]);
        expect(onModelSelect).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(search.element);
        expect(wrapper.emitted('close')).toBeUndefined();
    });

    it('user given permissions opened from the editor when choosing a mode then keeps editor focus throughout', async () => {
        const { wrapper, onPermissionModeSelect } = renderPicker();
        const search = wrapper.get('input');
        search.element.focus();

        await search.trigger('keydown', { key: 'p', ctrlKey: true });
        await flushPromises();
        expect(document.activeElement).toBe(search.element);

        await search.trigger('keydown', { key: 'ArrowDown' });
        expect(
            wrapper
                .get('[data-permission-mode="accept-edits"]')
                .attributes('data-keyboard-highlighted')
        ).toBe('true');
        await search.trigger('keydown', { key: 'Enter' });
        await flushPromises();

        expect(onPermissionModeSelect).toHaveBeenCalledExactlyOnceWith('accept-edits');
        expect(document.activeElement).toBe(search.element);
        expect(wrapper.find('[data-permission-mode-options]').exists()).toBe(false);
    });

    it('user given a focused editor when clicking a model control then retains editor focus', async () => {
        const { wrapper } = renderPicker();
        const search = wrapper.get('input');
        const fast = wrapper.get('[data-speed-toggle]');
        search.element.focus();

        const pointerDown = new PointerEvent('pointerdown', {
            bubbles: true,
            cancelable: true,
            button: 0,
            pointerType: 'mouse',
        });
        fast.element.dispatchEvent(pointerDown);
        await fast.trigger('click');

        expect(pointerDown.defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(search.element);
    });

    it('user given the editor at the end when adjusting effort then previews levels without moving focus', async () => {
        const { wrapper, onModelSelect } = renderPicker();
        const search = wrapper.get('input');
        search.element.focus();

        await search.trigger('keydown', { key: 'ArrowRight' });
        expect(wrapper.get('[data-model-id="10"]').text()).toContain('High');
        await search.trigger('keydown', { key: 'ArrowLeft' });
        expect(wrapper.get('[data-model-id="10"]').text()).toContain('Medium');
        expect(document.activeElement).toBe(search.element);
        expect(onModelSelect).not.toHaveBeenCalled();
    });

    it('user given configured models when activating the provider add button then opens model settings', async () => {
        const openSettingsWindow = vi.fn().mockResolvedValue(undefined);
        const { wrapper } = renderPicker(vi.fn(), data, vi.fn(), openSettingsWindow);

        await wrapper.get('nav button[aria-label="Settings"]').trigger('click');
        await flushPromises();

        expect(openSettingsWindow).toHaveBeenCalledExactlyOnceWith('models');
        expect(wrapper.emitted('close')).toHaveLength(1);
    });

    it('user given no configured models when opening the picker then sees an empty state without a provider rail', async () => {
        const openSettingsWindow = vi.fn().mockResolvedValue(undefined);
        const { wrapper } = renderPicker(
            vi.fn(),
            { ...data, models: [] },
            vi.fn(),
            openSettingsWindow
        );

        expect(wrapper.find('[data-provider-nav]').exists()).toBe(false);
        await wrapper.get('[data-settings-action]').trigger('click');
        await flushPromises();

        expect(openSettingsWindow).toHaveBeenCalledExactlyOnceWith('models');
        expect(wrapper.emitted('close')).toHaveLength(1);
    });
});

describe('given a conversation with models offering different reasoning levels', () => {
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
        expect(wrapper.get('[role="option"]').text()).toContain('Plain model');
        expect(wrapper.get('[data-speed-toggle]').attributes('disabled')).toBeUndefined();
    });

    it('user changes effort with arrow keys and selects without a pointer', async () => {
        const { wrapper, onModelSelect } = renderPicker();
        const search = wrapper.get('input');
        await search.setValue('sonnet');
        await search.trigger('keydown', { key: 'ArrowRight' });
        const slider = wrapper.get('[data-model-id="20"] [role="slider"]');

        expect(document.activeElement).toBe(search.element);
        await search.trigger('keydown', { key: 'ArrowLeft' });
        expect(slider.attributes('aria-valuetext')).toBe('Low');
        expect(onModelSelect).not.toHaveBeenCalled();

        await search.trigger('keydown', { key: 'Enter' });
        await flushPromises();

        expect(onModelSelect).toHaveBeenCalledWith(20, 'low');
        expect(wrapper.emitted('close')).toHaveLength(1);
    });

    it('user keeps a keyboard effort change after switching providers and returning', async () => {
        const { wrapper } = renderPicker();
        const onModelEffortChange = vi.fn();
        await wrapper.setProps({ onModelEffortChange });
        const search = wrapper.get('input');

        await search.trigger('keydown', { key: 'ArrowRight' });
        await search.trigger('keydown', { key: 'ArrowLeft' });
        expect(onModelEffortChange).toHaveBeenCalledExactlyOnceWith(10, 'medium');

        await search.trigger('keydown', { key: 'Tab' });
        expect(wrapper.get('[data-provider-index="2"]').attributes('aria-pressed')).toBe('true');
        await search.trigger('keydown', { key: 'Tab', shiftKey: true });

        expect(wrapper.get('[data-provider-index="1"]').attributes('aria-pressed')).toBe('true');
        expect(
            wrapper.get('[data-model-id="10"] [role="slider"]').attributes('aria-valuetext')
        ).toBe('Medium');
    });

    it('user browses to the maximum effort with arrow keys then sees the selected depth clearly', async () => {
        const { wrapper } = renderPicker();
        const search = wrapper.get('input');
        const row = wrapper.get('[data-model-id="10"]');

        await search.trigger('keydown', { key: 'ArrowRight' });
        await search.trigger('keydown', { key: 'ArrowRight' });

        expect(row.get('[role="slider"]').attributes('aria-valuetext')).toBe('Max');
        expect(row.text()).toContain('Max');
        expect(row.get('[data-effort-fill]').attributes('style')).toContain('width: 100%');
        expect(row.get('[data-effort-fill]').classes()).toContain('bg-model-picker-selection');
        expect(row.get('[data-effort-label]').classes()).toContain('font-semibold');
    });

    it('user highlights a model with the keyboard then sees and can use its favorite action', async () => {
        const { wrapper, onModelSelect } = renderPicker();
        const onFavoritesChange = vi.fn().mockResolvedValue(undefined);
        await wrapper.setProps({ onFavoritesChange });
        const search = wrapper.get('input');
        search.element.focus();

        await search.trigger('keydown', { key: 'ArrowDown' });
        const favorite = wrapper.get('[data-model-id="10"] [data-favorite-model="10"]');
        expect(favorite.classes()).toContain('opacity-100');
        expect(favorite.classes()).toContain('pointer-events-auto');

        await favorite.trigger('click');
        await flushPromises();

        expect(onFavoritesChange).toHaveBeenCalledExactlyOnceWith([10]);
        expect(onModelSelect).not.toHaveBeenCalled();
        expect(wrapper.emitted('close')).toBeUndefined();
        expect(document.activeElement).toBe(search.element);
    });

    it('user given a highlighted model when clicking the lightning control then changes only the conversation speed', async () => {
        const { wrapper, onModelSelect, onSpeedModeSelect } = renderPicker();
        const toggle = wrapper.get('[data-speed-toggle]');

        expect(toggle.attributes('aria-pressed')).toBe('false');
        await toggle.trigger('click');
        await flushPromises();

        expect(onSpeedModeSelect).toHaveBeenCalledExactlyOnceWith('fast');
        expect(onModelSelect).not.toHaveBeenCalled();
        expect(wrapper.emitted('close')).toBeUndefined();
    });

    it('user given a Fast conversation when switching providers and selecting another model then keeps Fast enabled', async () => {
        const { wrapper, onModelSelect, onSpeedModeSelect } = renderPicker(vi.fn(), {
            ...data,
            speedMode: 'fast',
        });
        await wrapper.get('[data-provider-index="2"]').trigger('click');
        await wrapper.get('[data-model-id="20"]').trigger('pointermove');
        await wrapper.get('input').trigger('keydown', { key: 'ArrowDown' });
        expect(wrapper.get('[data-speed-toggle]').attributes('aria-pressed')).toBe('true');
        await wrapper.get('input').trigger('keydown', { key: 'Enter' });
        await flushPromises();
        expect(onModelSelect).toHaveBeenCalledExactlyOnceWith(30);
        expect(onSpeedModeSelect).not.toHaveBeenCalled();
    });

    it('user given a pending effort change when pressing Ctrl+F then turns Fast off without committing or losing the effort', async () => {
        const { wrapper, onModelSelect, onSpeedModeSelect } = renderPicker(vi.fn(), {
            ...data,
            speedMode: 'fast',
        });
        await wrapper.get('input').trigger('keydown', { key: 'ArrowRight' });
        const search = wrapper.get('input');
        const slider = wrapper.get('[data-model-id="10"] [role="slider"]');
        await search.trigger('keydown', { key: 'ArrowLeft' });
        await search.trigger('keydown', { key: 'f', ctrlKey: true });
        await wrapper.setProps({ data: { ...data, speedMode: 'standard' } });
        await flushPromises();

        expect(onSpeedModeSelect).toHaveBeenCalledExactlyOnceWith('standard');
        expect(onModelSelect).not.toHaveBeenCalled();
        expect(slider.attributes('aria-valuetext')).toBe('Medium');
        expect(document.activeElement).toBe(search.element);
        expect(wrapper.emitted('close')).toBeUndefined();
    });

    it('user given a model row when dragging diagonally then changes only the effort on release', async () => {
        const { wrapper, onModelSelect, onSpeedModeSelect } = renderPicker();
        const row = wrapper.get('[data-model-id="10"]');
        mockRowBounds(row.element);
        await row.trigger('pointerdown', { clientX: 15, clientY: 16, button: 0 });
        await row.trigger('pointermove', { clientX: 50, clientY: -30 });
        expect(wrapper.get('[data-current-model-settings]').text()).toBe('Max');
        expect(onModelSelect).not.toHaveBeenCalled();
        await row.trigger('pointerup', { clientX: 50, clientY: -30 });
        await flushPromises();
        expect(onModelSelect).toHaveBeenCalledExactlyOnceWith(10, 'max', false);
        expect(onSpeedModeSelect).not.toHaveBeenCalled();
        expect(wrapper.find('[data-current-model-settings]').exists()).toBe(false);
    });

    it('user given a model effort slider when dragging it then can continue adjusting from the editor', async () => {
        const { wrapper } = renderPicker();
        const search = wrapper.get('input');
        const row = wrapper.get('[data-model-id="10"]');
        search.element.focus();
        mockRowBounds(row.element);

        await row.trigger('pointerdown', { clientX: 15, clientY: 16, button: 0 });
        await row.trigger('pointermove', { clientX: 50, clientY: 16 });
        await row.trigger('pointerup', { clientX: 50, clientY: 16 });
        await flushPromises();

        const slider = row.get('[role="slider"]');
        expect(document.activeElement).toBe(search.element);

        await search.trigger('keydown', { key: 'ArrowRight' });
        await search.trigger('keydown', { key: 'ArrowLeft' });
        expect(slider.attributes('aria-valuetext')).toBe('High');
    });

    it('user given a Fast conversation when dragging vertically then leaves both model and speed unchanged', async () => {
        const { wrapper, onModelSelect, onSpeedModeSelect } = renderPicker(vi.fn(), {
            ...data,
            speedMode: 'fast',
        });
        const row = wrapper.get('[data-model-id="10"]');
        mockRowBounds(row.element);
        await row.trigger('pointerdown', { clientX: 10, clientY: 10, button: 0 });
        await row.trigger('pointermove', { clientX: 10, clientY: 50 });
        await row.trigger('pointerup', { clientX: 10, clientY: 50 });
        await row.trigger('click', { clientX: 10 });
        expect(onSpeedModeSelect).not.toHaveBeenCalled();
        expect(onModelSelect).not.toHaveBeenCalled();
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

    it('user sees no effort fill when the model depth is Off', () => {
        const pickerData = {
            ...data,
            reasoningLevel: 'off',
            models: [
                { ...data.models[0]!, reasoningLevels: ['off', 'low', 'medium', 'high', 'max'] },
                ...data.models.slice(1),
            ],
        } satisfies ModelDropdownData;
        const { wrapper } = renderPicker(vi.fn(), pickerData);

        expect(
            wrapper.get('[data-model-id="10"] [data-effort-fill]').attributes('style')
        ).toContain('width: 0%');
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

    it('user given a focused editor then pressing Ctrl+S bookmarks without selecting the model', async () => {
        const { wrapper, onModelSelect } = renderPicker();
        const onFavoritesChange = vi.fn().mockResolvedValue(undefined);
        await wrapper.setProps({ onFavoritesChange });
        const search = wrapper.get('input');
        search.element.focus();

        await search.trigger('keydown', { key: 's', ctrlKey: true });
        await flushPromises();

        expect(onFavoritesChange).toHaveBeenCalledExactlyOnceWith([10]);
        expect(onModelSelect).not.toHaveBeenCalled();
        expect(wrapper.emitted('close')).toBeUndefined();
        expect(document.activeElement).toBe(search.element);
        expect(wrapper.get('[data-favorite-model="10"]').attributes('aria-description')).toBe(
            'Favorite GPT-6 (Ctrl+S)'
        );
    });

    it('user given an unmodified editor when viewing keyboard guidance then sees only navigation hints', async () => {
        const { wrapper } = renderPicker();
        await wrapper.setProps({ onFavoritesChange: vi.fn() });

        expect(wrapper.find('[data-keyboard-hint="speed"]').exists()).toBe(false);
        expect(wrapper.find('[data-keyboard-hint="permissions"]').exists()).toBe(false);
        expect(wrapper.find('[data-keyboard-hint="favorite"]').exists()).toBe(false);
        expect(wrapper.get('[data-speed-toggle]').attributes('aria-description')).toContain(
            'Ctrl+F'
        );
        expect(
            wrapper.get('[data-permission-mode-trigger]').attributes('aria-description')
        ).toContain('Ctrl+P');
        expect(wrapper.get('[data-favorite-model="10"]').attributes('aria-description')).toContain(
            'Ctrl+S'
        );
        expect(wrapper.get('[data-keyboard-hint-row="primary"]').classes()).toContain(
            'justify-start'
        );
        expect(
            wrapper.get('[data-keyboard-hint-row="primary"]').findAll('[data-keyboard-hint]')
        ).toHaveLength(3);

        await wrapper.get('input').trigger('keydown', { key: 'Control', ctrlKey: true });
        expect(wrapper.find('[data-keyboard-hint="speed"]').exists()).toBe(true);
        expect(wrapper.find('[data-keyboard-hint="permissions"]').exists()).toBe(true);
        expect(wrapper.find('[data-keyboard-hint="favorite"]').exists()).toBe(true);
        expect(wrapper.findAll('[data-keyboard-hint-row]')).toHaveLength(1);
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

    it('user given an open permission menu when pressing Escape in the editor then closes only the menu', async () => {
        const { wrapper, onPermissionModeSelect } = renderPicker();
        const search = wrapper.get('input');
        const trigger = wrapper.get('[data-permission-mode-trigger]');
        search.element.focus();
        await search.trigger('keydown', { key: 'p', ctrlKey: true });
        await flushPromises();
        expect(trigger.attributes('aria-expanded')).toBe('true');

        await search.trigger('keydown', { key: 'Escape' });
        await flushPromises();
        expect(wrapper.emitted('close')).toBeUndefined();
        expect(trigger.attributes('aria-expanded')).toBe('false');
        expect(onPermissionModeSelect).not.toHaveBeenCalled();

        await search.trigger('keydown', { key: 'Escape' });
        expect(wrapper.emitted('close')).toHaveLength(1);
    });

    it('user types f and p in search without changing speed or opening permissions', async () => {
        const { wrapper, onModelSelect, onSpeedModeSelect } = renderPicker();
        const onFavoritesChange = vi.fn();
        await wrapper.setProps({ onFavoritesChange });
        const search = wrapper.get('input');
        await search.trigger('keydown', { key: 'f' });
        await search.trigger('keydown', { key: 'p' });
        await search.trigger('keydown', { key: 's' });
        await search.trigger('keydown', { key: 'p', isComposing: true, altKey: true });
        await flushPromises();

        expect(onModelSelect).not.toHaveBeenCalled();
        expect(onSpeedModeSelect).not.toHaveBeenCalled();
        expect(onFavoritesChange).not.toHaveBeenCalled();
        expect(wrapper.find('[data-permission-mode-options]').exists()).toBe(false);
    });

    it('user switches Fast from search with the shortcut and keeps the query and focus', async () => {
        const { wrapper, onModelSelect, onSpeedModeSelect } = renderPicker();
        const search = wrapper.get('input');
        search.element.focus();
        await search.setValue('GPT');
        await search.trigger('keydown', { key: 'f', ctrlKey: true });
        await flushPromises();
        await search.trigger('keydown', { key: 'f', ctrlKey: true, repeat: true });

        expect(onSpeedModeSelect).toHaveBeenCalledExactlyOnceWith('fast');
        expect(onModelSelect).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(search.element);
        expect(search.element.value).toBe('GPT');
        expect(wrapper.emitted('close')).toBeUndefined();
    });

    it('user opens permissions with Ctrl+P without applying a mode or selecting a model', async () => {
        const { wrapper, onModelSelect, onPermissionModeSelect } = renderPicker();
        const search = wrapper.get('input');
        search.element.focus();
        await search.trigger('keydown', { key: 'p', ctrlKey: true });
        await flushPromises();

        expect(wrapper.get('[data-permission-mode="ask"]').attributes('aria-checked')).toBe('true');
        expect(onPermissionModeSelect).not.toHaveBeenCalled();
        expect(onModelSelect).not.toHaveBeenCalled();
        expect(wrapper.emitted('close')).toBeUndefined();
        expect(document.activeElement).toBe(search.element);
    });

    it('user gets an available permission shortcut when Ctrl+P belongs to the window', async () => {
        const { wrapper } = renderPicker(vi.fn(), { ...data, reservedShortcuts: ['Mod+P'] });
        const search = wrapper.get('input');
        const permission = wrapper.get('[data-permission-mode-trigger]');

        expect(permission.attributes('aria-description')).toContain('Alt+P');
        await search.trigger('keydown', { key: 'p', altKey: true });
        expect(permission.attributes('aria-expanded')).toBe('true');
    });

    it('user keeps configured shortcuts when they overlap speed and permissions', async () => {
        const { wrapper, onModelSelect, onSpeedModeSelect } = renderPicker(vi.fn(), {
            ...data,
            reservedShortcuts: ['Mod+F', 'Mod+P'],
        });
        const search = wrapper.get('input');
        await search.trigger('keydown', { key: 'f', ctrlKey: true });
        await search.trigger('keydown', { key: 'p', ctrlKey: true });
        await flushPromises();

        expect(onModelSelect).not.toHaveBeenCalled();
        expect(onSpeedModeSelect).not.toHaveBeenCalled();
        expect(wrapper.find('[data-permission-mode-options]').exists()).toBe(false);
    });

    it('user given an empty search when using the Fast shortcut then changes only the session speed', async () => {
        const { wrapper, onModelSelect, onSpeedModeSelect } = renderPicker();
        await wrapper.get('input').setValue('no results');
        expect(wrapper.findAll('[data-model-id]')).toHaveLength(0);
        await wrapper.get('input').trigger('keydown', { key: 'f', ctrlKey: true });
        await flushPromises();

        expect(onSpeedModeSelect).toHaveBeenCalledExactlyOnceWith('fast');
        expect(onModelSelect).not.toHaveBeenCalled();
    });

    it('user keeps the picker open when model selection fails and can retry', async () => {
        const onModelSelect = vi
            .fn()
            .mockRejectedValueOnce(new Error('Model unavailable'))
            .mockResolvedValue(undefined);
        const { wrapper } = renderPicker(onModelSelect);

        await wrapper.get('[data-provider-index="2"]').trigger('click');
        await wrapper.get('[role="option"]').trigger('click');
        await flushPromises();
        expect(alertError).toHaveBeenCalledWith('Could not complete. Please try again.');
        expect(wrapper.find('[role="alert"]').exists()).toBe(false);
        expect(wrapper.emitted('close')).toBeUndefined();

        await wrapper.get('[role="option"]').trigger('click');
        await flushPromises();
        expect(wrapper.emitted('close')).toHaveLength(1);
    });

    it('user given the editor when pressing Tab then cycles providers while keeping the active model visible', async () => {
        const { wrapper } = renderPicker();
        const search = wrapper.get('input');
        search.element.focus();
        await search.trigger('keydown', { key: 'Tab' });
        await flushPromises();

        expect(document.activeElement).toBe(search.element);
        expect(wrapper.findAll('[data-model-id]')).toHaveLength(2);
        expect(wrapper.get('[data-provider-index="2"]').attributes('aria-pressed')).toBe('true');
    });

    it('user given three providers when tabbing from search then cycles only providers until Enter selects the highlighted model', async () => {
        const { wrapper, onModelSelect } = renderPicker(vi.fn(), {
            ...data,
            favoriteModelIds: [10],
            models: [
                ...data.models,
                { ...data.models[2]!, id: 40, providerId: 3, providerName: 'Other' },
            ],
        });
        const search = wrapper.get('input');
        search.element.focus();
        for (const [shiftKey, provider] of [
            [true, 3],
            [false, 1],
            [false, 2],
        ] as const) {
            await search.trigger('keydown', { key: 'Tab', shiftKey });
            const selected = wrapper.get(`[data-provider-index="${provider}"]`);
            expect(selected.attributes('aria-pressed')).toBe('true');
            expect(document.activeElement).toBe(search.element);
        }
        expect(onModelSelect).not.toHaveBeenCalled();
        await search.trigger('keydown', { key: 'Enter' });
        await flushPromises();
        expect(onModelSelect).toHaveBeenCalledExactlyOnceWith(20, 'high');
        expect(wrapper.emitted('close')).toHaveLength(1);
    });

    it('user given a Fast control when pressing Tab then switches provider and retains editor focus', async () => {
        const { wrapper } = renderPicker(vi.fn(), {
            ...data,
            models: [
                ...data.models,
                { ...data.models[2]!, id: 40, providerId: 3, providerName: 'Other' },
            ],
        });
        const fast = wrapper.get('[data-speed-toggle]');
        (fast.element as HTMLElement).focus();
        const search = wrapper.get('input');

        await fast.trigger('keydown', { key: 'Tab' });

        expect(wrapper.get('[data-provider-index="2"]').attributes('aria-pressed')).toBe('true');
        expect(document.activeElement).toBe(search.element);
    });

    it('user given a provider control when pressing Tab then selects the next provider without moving editor focus', async () => {
        const { wrapper } = renderPicker(vi.fn(), {
            ...data,
            models: [
                ...data.models,
                { ...data.models[2]!, id: 40, providerId: 3, providerName: 'Other' },
            ],
        });
        const firstProvider = wrapper.get('[data-provider-index="1"]');
        (firstProvider.element as HTMLElement).focus();

        await firstProvider.trigger('keydown', { key: 'Tab' });

        const selectedProvider = wrapper.get('[data-provider-index="2"]');
        expect(selectedProvider.attributes('aria-pressed')).toBe('true');
        expect(document.activeElement).toBe(wrapper.get('input').element);
    });

    it('user given no configured models when pressing Tab then keeps the editor focused', async () => {
        const { wrapper } = renderPicker(vi.fn(), { ...data, models: [] });
        const search = wrapper.get('input');
        search.element.focus();
        const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });

        search.element.dispatchEvent(tab);

        expect(tab.defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(search.element);
    });

    it('user given a single provider when pressing Tab then keeps focus on the editor', async () => {
        const { wrapper } = renderPicker(vi.fn(), { ...data, models: [data.models[0]!] });
        const controls = [
            wrapper.get('input'),
            wrapper.get('[data-speed-toggle]'),
            wrapper.get('[data-permission-mode-trigger]'),
        ];
        (controls[0]!.element as HTMLElement).focus();

        for (const control of controls) {
            const tab = new KeyboardEvent('keydown', {
                key: 'Tab',
                bubbles: true,
                cancelable: true,
            });
            control.element.dispatchEvent(tab);
            expect(tab.defaultPrevented).toBe(true);
        }
        expect(document.activeElement).toBe(controls[0]!.element);
    });

    it('user given a pending effort when tabbing to a new provider then Enter selects its model with its own effort', async () => {
        const { wrapper, onModelSelect } = renderPicker();
        const onFavoritesChange = vi.fn();
        await wrapper.setProps({ onFavoritesChange });
        await wrapper.get('input').trigger('keydown', { key: 'ArrowRight' });
        const search = wrapper.get('input');
        const previous = wrapper.get('[data-model-id="10"] [role="slider"]');
        await search.trigger('keydown', { key: 'ArrowLeft' });
        expect(previous.attributes('aria-valuetext')).toBe('Medium');
        await previous.trigger('keydown', { key: 'Tab' });
        await flushPromises();

        const next = wrapper.get('[data-model-id="20"] [role="slider"]');
        expect(document.activeElement).toBe(search.element);
        expect(next.attributes('aria-valuetext')).toBe('High');
        expect(onModelSelect).not.toHaveBeenCalled();
        await search.trigger('keydown', { key: 'Enter' });
        await flushPromises();
        expect(onModelSelect).toHaveBeenCalledExactlyOnceWith(20, 'high');
        expect(onFavoritesChange).not.toHaveBeenCalled();
        expect(wrapper.emitted('close')).toHaveLength(1);
    });

    it('user given a single provider when pressing Tab then retains the pending effort for Enter', async () => {
        const { wrapper, onModelSelect } = renderPicker(vi.fn(), {
            ...data,
            models: data.models.slice(0, 1),
        });
        const search = wrapper.get('input');
        await search.trigger('keydown', { key: 'ArrowRight' });
        await search.trigger('keydown', { key: 'ArrowLeft' });
        const tab = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true, bubbles: true });
        search.element.dispatchEvent(tab);
        expect(tab.defaultPrevented).toBe(true);
        await search.trigger('keydown', { key: 'Enter' });
        await flushPromises();
        expect(onModelSelect).toHaveBeenCalledExactlyOnceWith(10, 'medium');
    });

    it('user given a search when pressing modified Tab or composing then keeps the results until plain Tab switches providers', async () => {
        const { wrapper } = renderPicker();
        const search = wrapper.get('input');
        await search.setValue('GPT');
        await search.trigger('keydown', { key: 'Tab', ctrlKey: true });
        await search.trigger('keydown', { key: 'Tab', isComposing: true });
        expect(search.element.value).toBe('GPT');
        await search.trigger('keydown', { key: 'Tab' });
        expect(search.element.value).toBe('');
        expect(wrapper.get('[data-provider-index="2"]').attributes('aria-pressed')).toBe('true');
    });

    it('user given a pending effort when using Fast and permissions shortcuts then keeps the pending model depth', async () => {
        const { wrapper, onModelSelect, onPermissionModeSelect, onSpeedModeSelect } =
            renderPicker();
        const search = wrapper.get('input');
        const slider = wrapper.get('[role="slider"]');
        const permission = wrapper.get('[data-permission-mode-trigger]');
        search.element.focus();
        await search.trigger('keydown', { key: 'ArrowRight' });
        await search.trigger('keydown', { key: 'ArrowLeft' });
        await search.trigger('keydown', { key: 'f', ctrlKey: true });
        await search.trigger('keydown', { key: 'p', ctrlKey: true });
        await search.trigger('keydown', { key: 'ArrowDown' });
        await flushPromises();
        expect(document.activeElement).toBe(search.element);
        expect(slider.attributes('aria-valuetext')).toBe('Medium');
        expect(onModelSelect).not.toHaveBeenCalled();
        expect(onPermissionModeSelect).not.toHaveBeenCalled();
        expect(onSpeedModeSelect).toHaveBeenCalledExactlyOnceWith('fast');
        expect(permission.attributes('aria-expanded')).toBe('true');
        await search.trigger('keydown', { key: 'Escape' });
        expect(permission.attributes('aria-expanded')).toBe('false');
        await search.trigger('keydown', { key: 'Enter' });
        expect(onModelSelect).toHaveBeenCalledExactlyOnceWith(10, 'medium');
    });

    it('user given no matching models when opening permissions then keeps the query and editor focus', async () => {
        const { wrapper } = renderPicker();
        await wrapper.setProps({ onSpeedModeSelect: undefined });
        const search = wrapper.get('input');
        search.element.focus();
        await search.setValue('no matches');
        await search.trigger('keydown', { key: 'p', ctrlKey: true });
        expect(document.activeElement).toBe(search.element);
        await search.trigger('keydown', { key: 'ArrowUp' });
        expect(document.activeElement).toBe(search.element);
        expect(wrapper.find('[data-permission-mode-options]').exists()).toBe(true);
        expect(search.element.value).toBe('no matches');
        await search.trigger('keydown', { key: 'Escape' });
        expect(document.activeElement).toBe(search.element);
    });

    it('user given a focused editor when pressing Ctrl+S then bookmarks once without selecting the model', async () => {
        const { wrapper, onModelSelect } = renderPicker();
        const onFavoritesChange = vi.fn();
        await wrapper.setProps({ onFavoritesChange });
        const search = wrapper.get('input');
        search.element.focus();
        await search.trigger('keydown', { key: 'ArrowRight' });
        await search.trigger('keydown', { key: 'ArrowLeft' });
        await search.trigger('keydown', { key: 's', ctrlKey: true });
        await flushPromises();
        await search.trigger('keydown', { key: 's', ctrlKey: true, repeat: true });
        expect(onFavoritesChange).toHaveBeenCalledExactlyOnceWith([10]);
        expect(document.activeElement).toBe(search.element);
        expect(onModelSelect).not.toHaveBeenCalled();
        expect(wrapper.emitted('close')).toBeUndefined();
        await search.trigger('keydown', { key: 'Enter' });
        expect(onModelSelect).toHaveBeenCalledExactlyOnceWith(10, 'medium');
    });

    it('user given a favorites filter when searching then sees all providers without the rail and can select a non-favorite', async () => {
        const { wrapper, onModelSelect } = renderPicker(undefined, {
            ...data,
            favoriteModelIds: [10],
        });
        await wrapper.get('[data-provider-index="favorites"]').trigger('click');
        const search = wrapper.get('input');
        await search.setValue('Anthropic');
        expect(wrapper.find('[data-provider-nav]').exists()).toBe(false);
        expect(wrapper.get('[data-model-list]').text()).toContain('Claude Sonnet');
        expect(wrapper.get('[data-model-list]').text()).toContain('Plain model');
        await search.setValue('no matches');
        expect(wrapper.find('[data-provider-nav]').exists()).toBe(false);
        await search.setValue('');
        expect(wrapper.get('[data-provider-index="favorites"]').attributes('aria-pressed')).toBe(
            'true'
        );
        expect(wrapper.findAll('[data-model-id]')).toHaveLength(1);
        expect(wrapper.get('[data-model-list]').text()).toContain('GPT-6');
        await search.setValue('sonnet');
        await search.trigger('keydown', { key: 'Enter' });
        expect(onModelSelect).toHaveBeenCalledExactlyOnceWith(20, 'high');
    });

    it('user given a search query when moving the caret and cycling providers then keeps editor focus and can select a model', async () => {
        const { wrapper, onModelSelect } = renderPicker();
        const search = wrapper.get('input');
        search.element.focus();
        await search.setValue('GPT');
        search.element.setSelectionRange(1, 1);
        await search.trigger('keydown', { key: 'ArrowLeft' });
        expect(document.activeElement).toBe(search.element);
        search.element.setSelectionRange(0, 3);
        await search.trigger('keydown', { key: 'ArrowLeft' });
        expect(document.activeElement).toBe(search.element);
        search.element.setSelectionRange(0, 0);
        await search.trigger('keydown', { key: 'ArrowLeft' });
        expect(document.activeElement).toBe(search.element);
        await search.setValue('');
        await search.trigger('keydown', { key: 'Tab' });
        expect(wrapper.get('[data-provider-index="2"]').attributes('aria-pressed')).toBe('true');
        expect(document.activeElement).toBe(search.element);
        expect(search.element.value).toBe('');
        await search.trigger('keydown', { key: 'Enter' });
        await flushPromises();
        expect(onModelSelect).toHaveBeenCalledExactlyOnceWith(20, 'high');
    });

    it('user given filtered models when holding Ctrl then sees shortcuts in place of effort until release', async () => {
        const { wrapper, onModelSelect } = renderPicker();
        const search = wrapper.get('input');
        await search.setValue('sonnet');
        const row = wrapper.get('[data-model-id="20"]');
        expect(row.text()).toContain('High');
        expect(row.text()).not.toContain('Ctrl+1');

        await search.trigger('keydown', { key: 'Control', ctrlKey: true });
        expect(row.text()).toContain('Ctrl+1');
        expect(row.text()).not.toContain('High');
        await search.trigger('keyup', { key: 'Control' });
        expect(row.text()).toContain('High');
        expect(row.text()).not.toContain('Ctrl+1');
        expect(onModelSelect).not.toHaveBeenCalled();

        await search.trigger('keydown', { key: '1', ctrlKey: true });
        await flushPromises();
        expect(onModelSelect).toHaveBeenCalledExactlyOnceWith(20, 'high');
        expect(wrapper.emitted('close')).toHaveLength(1);
    });

    it('user given a Mac when holding Command then sees the matching model shortcut', async () => {
        const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
        try {
            const { wrapper } = renderPicker();
            const search = wrapper.get('input');
            const row = wrapper.get('[data-model-id="10"]');
            await search.trigger('keydown', { key: 'Control', ctrlKey: true });
            expect(row.text()).toContain('High');
            await search.trigger('keyup', { key: 'Control' });
            await search.trigger('keydown', { key: 'Meta', metaKey: true });
            expect(row.text()).toContain('Cmd+1');
            expect(row.text()).not.toContain('High');
            await search.trigger('keyup', { key: 'Meta' });
            expect(row.text()).toContain('High');
        } finally {
            platform.mockRestore();
        }
    });

    it('user given a pending effort when previewing and pressing Ctrl+1 then selects that effort', async () => {
        const { wrapper, onModelSelect } = renderPicker();
        await wrapper.get('input').trigger('keydown', { key: 'ArrowRight' });
        const row = wrapper.get('[data-model-id="10"]');
        const search = wrapper.get('input');
        await search.trigger('keydown', { key: 'ArrowLeft' });
        expect(row.text()).toContain('Medium');
        expect(row.text()).not.toContain('Ctrl+1');

        await search.trigger('keydown', { key: 'Control', ctrlKey: true });
        expect(row.text()).toContain('Ctrl+1');
        expect(row.get('[role="slider"]').attributes('aria-valuetext')).toBe('Medium');
        await search.trigger('keydown', { key: '1', ctrlKey: true });
        await flushPromises();

        expect(onModelSelect).toHaveBeenCalledExactlyOnceWith(10, 'medium');
        expect(wrapper.emitted('close')).toHaveLength(1);
    });

    it('user given a reserved shortcut when holding Ctrl then sees only available shortcuts until window blur', async () => {
        const { wrapper } = renderPicker(vi.fn(), {
            ...data,
            activeProviderId: 2,
            reservedShortcuts: ['Mod+1'],
        });
        await wrapper.get('input').trigger('keydown', { key: 'Control', ctrlKey: true });
        expect(wrapper.get('[data-model-id="20"]').text()).toContain('High');
        expect(wrapper.text()).not.toContain('Ctrl+1');
        expect(wrapper.get('[data-model-id="30"]').text()).toContain('Ctrl+2');

        window.dispatchEvent(new Event('blur'));
        await wrapper.vm.$nextTick();
        expect(wrapper.text()).not.toContain('Ctrl+2');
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
