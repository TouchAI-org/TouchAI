import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setLocale } from '@/i18n';
import ModelDropdownPopup from '@/views/SearchView/components/ModelDropdownPopup/index.vue';
import type { ModelDropdownData } from '@/views/SearchView/types';

function pickerData(): ModelDropdownData & { models: NonNullable<ModelDropdownData['models']> } {
    return {
        permissionMode: 'ask',
        speedMode: 'standard',
        activeModelId: '',
        activeProviderId: null,
        selectedModelId: '',
        selectedProviderId: null,
        searchQuery: '',
        toggleShortcut: 'Mod+M',
        models: Array.from({ length: 24 }, (_, index) => ({
            id: index + 1,
            modelId: `model-${index + 1}`,
            name: `Model ${index + 1}`,
            providerId: 1,
            providerName: 'Provider',
            reasoning: 0,
            tool_call: 1,
            modalities: null,
            attachment: 0,
            open_weights: 0,
        })),
    };
}

function openPicker() {
    const onModelSelect = vi.fn();
    const wrapper = mount(ModelDropdownPopup, { props: { data: pickerData(), onModelSelect } });
    const key = (key: string) => wrapper.vm.handleKeyDown(new KeyboardEvent('keydown', { key }));
    return { wrapper, key, onModelSelect };
}

const originalScrollIntoView = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'scrollIntoView'
);
beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
        configurable: true,
        value: vi.fn(),
    });
});
afterEach(() => {
    if (originalScrollIntoView)
        Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScrollIntoView);
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    vi.restoreAllMocks();
});

describe('user navigates a model list longer than the viewport', () => {
    it('user opens mixed model choices then sees circular type icons after the names without a type filter', async () => {
        setLocale('zh-CN');
        const data = pickerData();
        data.models = [
            { ...data.models[0]!, types: ['chat'] },
            { ...data.models[1]!, types: ['image'] },
            { ...data.models[2]!, types: ['chat', 'image'] },
            data.models[3]!,
        ];
        const wrapper = mount(ModelDropdownPopup, { props: { data } });
        const rows = wrapper.findAll('.model-dropdown-row');
        expect(
            rows.map((row) =>
                row.findAll('[role="img"]').map((icon) => icon.attributes('aria-label'))
            )
        ).toEqual([['聊天'], ['图片'], ['聊天', '图片'], ['未知类型']]);
        for (const [index, row] of rows.entries()) {
            const icon = row.get('[role="img"]');
            expect(icon.classes()).toContain('rounded-full');
            expect(icon.text()).toBe('');
            expect(icon.element.parentElement?.previousElementSibling?.textContent?.trim()).toBe(
                data.models[index]!.name
            );
        }
        expect(wrapper.find('[role="combobox"]').exists()).toBe(false);
        wrapper.unmount();
    });

    it('user keeps advancing beyond the first page when scrolling brings another row under a stationary pointer', async () => {
        const { wrapper, key, onModelSelect } = openPicker();
        for (let index = 0; index < 15; index += 1) {
            key('ArrowDown');
            await wrapper.vm.$nextTick();
            await wrapper.findAll('.model-dropdown-row')[2]!.trigger('mouseenter');
        }
        key('ArrowUp');
        key('Enter');
        await flushPromises();
        expect(onModelSelect).toHaveBeenCalledWith(15);
        wrapper.unmount();
    });

    it('user keeps the highlighted model when a refreshed model list arrives in a different order', async () => {
        const { wrapper, key, onModelSelect } = openPicker();
        for (let index = 0; index < 12; index += 1) key('ArrowDown');
        const data = pickerData();
        data.models.reverse();
        await wrapper.setProps({ data });
        key('Enter');
        await flushPromises();
        expect(onModelSelect).toHaveBeenCalledWith(13);
        wrapper.unmount();
    });

    it('user moves the pointer after keyboard navigation and can select the pointed row', async () => {
        const { wrapper, key, onModelSelect } = openPicker();
        key('ArrowDown');
        await wrapper.get('[data-show-more]').trigger('click', { detail: 1 });
        await wrapper.vm.$nextTick();
        wrapper
            .findAll('.model-dropdown-row')[8]!
            .element.dispatchEvent(
                new MouseEvent('pointermove', { clientX: 50, clientY: 100, bubbles: true })
            );
        key('Enter');
        await flushPromises();
        expect(onModelSelect).toHaveBeenCalledWith(9);
        wrapper.unmount();
    });

    it('user reaches the fifth result with arrows then keeps all results visible on moving up', async () => {
        const { wrapper, key } = openPicker();
        expect(wrapper.findAll('[data-model-id]')).toHaveLength(4);
        for (let index = 0; index < 4; index++) key('ArrowDown');
        await wrapper.vm.$nextTick();
        expect(wrapper.get('[data-highlighted="true"]').text()).toContain('Model 5');
        key('ArrowUp');
        await wrapper.vm.$nextTick();
        expect(wrapper.findAll('[data-model-id]')).toHaveLength(24);
        wrapper.unmount();
    });

    it('user clears a search for a later model then sees the first four choices again', async () => {
        const { wrapper } = openPicker();
        const input = wrapper.get('input');
        await input.setValue('Model 24');
        expect(wrapper.get('[data-highlighted="true"]').text()).toContain('Model 24');
        await input.setValue('');
        expect(wrapper.findAll('[data-model-id]')).toHaveLength(4);
        expect(wrapper.get('[data-highlighted="true"]').text()).toContain('Model 1');
        wrapper.unmount();
    });

    it('user filters the picker after navigating and starts at the first matching model', async () => {
        const { wrapper, key, onModelSelect } = openPicker();
        key('ArrowDown');
        const data = pickerData();
        data.searchQuery = 'Model 20';
        data.models = data.models.slice(19, 20);
        await wrapper.setProps({ data });
        key('Enter');
        await flushPromises();
        expect(onModelSelect).toHaveBeenCalledWith(20);
        wrapper.unmount();
    });
});
