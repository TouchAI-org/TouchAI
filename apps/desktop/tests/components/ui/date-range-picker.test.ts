import { CalendarDate } from '@internationalized/date';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DateRangePicker } from '@/components/ui/date-range-picker';

let wrapper: VueWrapper | undefined;
const range = { start: new CalendarDate(2026, 9, 1), end: new CalendarDate(2026, 9, 30) };

function mountPicker() {
    wrapper = mount(DateRangePicker, {
        attachTo: document.body,
        props: {
            modelValue: range,
            presets: [{ value: 'all', label: 'All time' }],
            label: 'Time range',
            placeholder: 'Custom dates',
            locale: 'en-US',
            previousMonthLabel: 'Previous month',
            nextMonthLabel: 'Next month',
            testId: 'dates',
        },
    });
    return wrapper;
}

function day(value: string) {
    const element = document.querySelector<HTMLElement>(
        `[data-value="${value}"]:not([data-outside-view])`
    );
    expect(element, value).not.toBeNull();
    return element!;
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 26, 12));
});

afterEach(async () => {
    wrapper?.unmount();
    await vi.runOnlyPendingTimersAsync();
    vi.useRealTimers();
});

describe('given a library date range picker inside the design system', () => {
    it('user opens a saved range then sees localized dates and styled calendar controls with an accessible name', async () => {
        const view = mountPicker();
        expect(view.get('[data-testid="dates-trigger"]').classes().sort()).toMatchSnapshot();
        await view.get('[data-testid="dates-trigger"]').trigger('click');
        await flushPromises();
        const content = document.querySelector('[data-testid="dates-content"]')!;
        expect(content.getAttribute('aria-label')).toBe('Time range');
        expect([...content.classList].sort()).toMatchSnapshot();
        expect([...day('2026-09-01').classList].sort()).toMatchSnapshot();
        expect(day('2026-09-01').getAttribute('aria-pressed')).toBe('true');
        expect(day('2026-09-30').getAttribute('aria-pressed')).toBe('true');
        expect(content.textContent).toContain('September 2026');
    });

    it('user changes a saved range with keyboard arrows then commits only the completed selection', async () => {
        const view = mountPicker();
        await view.get('[data-testid="dates-trigger"]').trigger('click');
        await flushPromises();
        day('2026-09-01').focus();
        day('2026-09-01').dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true })
        );
        await flushPromises();
        expect(view.emitted('update:modelValue')).toBeUndefined();
        day('2026-09-01').dispatchEvent(
            new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', bubbles: true })
        );
        await flushPromises();
        expect(document.activeElement).toBe(day('2026-09-02'));
        day('2026-09-02').dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true })
        );
        await flushPromises();
        expect(view.emitted('update:modelValue')).toEqual([
            [{ start: new CalendarDate(2026, 9, 1), end: new CalendarDate(2026, 9, 2) }],
        ]);
        expect(document.querySelector('[data-testid="dates-content"]')).toBeNull();
    });

    it('user presses Escape while editing a saved range then keeps the original range without another change', async () => {
        const view = mountPicker();
        await view.get('[data-testid="dates-trigger"]').trigger('click');
        await flushPromises();
        day('2026-09-12').focus();
        day('2026-09-12').click();
        await flushPromises();
        day('2026-09-12').dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })
        );
        await flushPromises();
        expect(view.emitted('update:modelValue')).toBeUndefined();
        expect(document.querySelector('[data-testid="dates-content"]')).toBeNull();
        await view.get('[data-testid="dates-trigger"]').trigger('click');
        await flushPromises();
        expect(day('2026-09-01').getAttribute('data-selection-start')).toBe('true');
        expect(day('2026-09-30').getAttribute('data-selection-end')).toBe('true');
    });

    it('user tries a day outside the permitted dates then cannot commit it', async () => {
        const view = mountPicker();
        await view.setProps({
            minValue: new CalendarDate(2026, 9, 5),
            maxValue: new CalendarDate(2026, 9, 25),
        });
        await view.get('[data-testid="dates-trigger"]').trigger('click');
        await flushPromises();
        expect(day('2026-09-01').getAttribute('aria-disabled')).toBe('true');
        day('2026-09-01').click();
        await flushPromises();
        expect(view.emitted('update:modelValue')).toBeUndefined();
    });
});
