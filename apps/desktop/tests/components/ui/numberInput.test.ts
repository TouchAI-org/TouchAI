import { NumberInput } from '@components/ui/input';
import { mount } from '@vue/test-utils';
import { expect, it } from 'vitest';

it('user sees the numeric value and its unit centered between two step buttons', () => {
    const wrapper = mount(NumberInput, {
        props: { id: 'font-size', modelValue: 15, min: 12, max: 24, unit: 'px' },
    });
    const field = wrapper.get('[role="spinbutton"]');
    expect(field.attributes('aria-valuetext')).toBe('15 px');
    expect(wrapper.findAll('button')).toHaveLength(2);
    expect({
        control: wrapper.classes().sort().join(' '),
        field: field.classes().sort().join(' '),
        unit: wrapper.get('span').classes().sort().join(' '),
    }).toMatchInlineSnapshot(`
      {
        "control": "bg-surface-sunken flex focus-within:bg-focus-surface h-9 items-center px-1 relative rounded-control t-control w-full",
        "field": "bg-transparent flex-1 font-serif h-full min-w-0 outline-none pr-5 tabular-nums text-center text-sm text-text-primary",
        "unit": "absolute left-1/2 ml-1 pointer-events-none text-compact text-text-secondary",
      }
    `);
    wrapper.unmount();
});
