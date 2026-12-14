import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import PermissionModePicker from '@/components/ui/permission-mode-picker/PermissionModePicker.vue';
import { setLocale } from '@/i18n';

const wrappers: ReturnType<typeof mount>[] = [];

function renderPicker(modelValue: 'ask' | 'accept-edits' | 'auto' | 'full-access' = 'ask') {
    const wrapper = mount(PermissionModePicker, {
        attachTo: document.body,
        props: { modelValue },
    });
    wrappers.push(wrapper);
    return wrapper;
}

beforeEach(() => setLocale('en-US'));
afterEach(() => wrappers.splice(0).forEach((wrapper) => wrapper.unmount()));

describe('given the user chooses a permission mode', () => {
    it('user reaches and selects full access with the keyboard', async () => {
        const wrapper = renderPicker();
        const trigger = wrapper.get('button');
        (trigger.element as HTMLButtonElement).focus();
        await trigger.trigger('keydown', { key: 'ArrowDown' });
        await flushPromises();

        const options = document.querySelector<HTMLElement>('[data-permission-mode-options]');
        expect(options).not.toBeNull();
        expect(options!.textContent).toContain('Ask before running commands and modifying files.');
        await options!.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
        await flushPromises();

        const fullAccess = document.querySelector<HTMLElement>(
            '[data-permission-mode="full-access"]'
        );
        expect(fullAccess).not.toBeNull();
        expect(document.activeElement).toBe(fullAccess);
        await fullAccess!.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
        );
        await flushPromises();

        expect(wrapper.emitted('update:modelValue')?.[0]).toEqual(['full-access']);
    });
});
