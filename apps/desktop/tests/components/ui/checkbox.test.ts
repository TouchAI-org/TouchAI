import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';

import { Checkbox } from '@/components/ui/checkbox';
import CheckboxNavigationRow from '@/components/ui/checkbox/CheckboxNavigationRow.vue';

enableAutoUnmount(afterEach);

describe('given a selection checkbox', () => {
    it('user opens details without changing selection then checks the row by its label', async () => {
        const view = mount(CheckboxNavigationRow, {
            attachTo: document.body,
            props: {
                label: 'Logs',
                trailing: '128 MB',
                checked: false,
            },
        });
        expect(view.classes().sort()).toMatchSnapshot();
        const details = view.get('button[aria-expanded]');
        expect(details.classes().sort()).toMatchSnapshot();
        expect(details.text()).toBe('');
        expect(details.attributes('aria-label')).toBe('Logs');
        expect(details.attributes('aria-expanded')).toBe('false');
        await details.trigger('click');
        expect(view.emitted('navigate')).toHaveLength(1);
        expect(view.emitted('update:checked')).toBeUndefined();
        await view.setProps({ expanded: true });
        expect(details.attributes('aria-expanded')).toBe('true');
        (view.get('label').element as HTMLElement).click();
        expect(view.emitted('update:checked')).toEqual([[true]]);
        await view.setProps({ disabled: true });
        expect(view.get<HTMLButtonElement>('button[aria-expanded]').element.disabled).toBe(true);
        expect(view.get<HTMLButtonElement>('[role=checkbox]').element.disabled).toBe(true);
        view.unmount();
    });
    it.each([false, true, 'indeterminate'] as const)(
        'user sees the selection state and consistent styling when checked is %s',
        (state) => {
            const view = mount(Checkbox, { props: { modelValue: state } });
            const checkbox = view.get('button');
            expect(checkbox.attributes('aria-checked')).toBe(
                state === 'indeterminate' ? 'mixed' : String(state)
            );
            expect(checkbox.classes().sort()).toMatchSnapshot();
            view.unmount();
        }
    );

    it('user selects an unchecked item and receives the checked value', async () => {
        const view = mount(Checkbox, { props: { modelValue: false } });
        await view.get('button').trigger('click');
        expect(view.emitted('update:modelValue')).toEqual([[true]]);
        view.unmount();
    });

    it('user tries to select a disabled item and its value stays unchanged', async () => {
        const view = mount(Checkbox, { props: { modelValue: false, disabled: true } });
        await view.get('button').trigger('click');
        expect(view.emitted('update:modelValue')).toBeUndefined();
        view.unmount();
    });
});
