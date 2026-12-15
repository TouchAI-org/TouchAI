import { NumberInput } from '@components/ui/input';
import { mount } from '@vue/test-utils';
import { expect, it } from 'vitest';
import { nextTick } from 'vue';

import { t } from '@/i18n';

const mountInput = () =>
    mount(NumberInput, {
        attachTo: document.body,
        props: { id: 'font-size', modelValue: 15, min: 12, max: 24, unit: 'px' },
    });

it('user sees the shared numeric control surface', () => {
    const wrapper = mountInput();
    expect(wrapper.classes().sort().join(' ')).toMatchInlineSnapshot(
        '"bg-surface-sunken flex focus-within:bg-focus-surface h-9 items-center px-1 relative rounded-control t-control w-full"'
    );
    wrapper.unmount();
});

it('user sees the value and unit and can step up and down by one', async () => {
    const wrapper = mountInput();
    await nextTick();
    const field = wrapper.get<HTMLInputElement>('[role="spinbutton"]');
    expect(field.element.value).toBe('15');
    expect(wrapper.text()).toContain('px');
    expect(field.attributes('aria-valuetext')).toBe('15 px');
    async function press(label: string) {
        const button = wrapper.get(`button[aria-label="${label}"]`);
        await button.trigger('pointerdown', { button: 0, pointerType: 'mouse' });
        await button.trigger('pointerup', { button: 0, pointerType: 'mouse' });
    }
    await press(t('common.increase'));
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([16]);
    await wrapper.setProps({ modelValue: 16 });
    expect(field.element.value).toBe('16');
    await press(t('common.decrease'));
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([15]);
    wrapper.unmount();
});
