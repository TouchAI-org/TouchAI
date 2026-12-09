import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setLocale } from '@/i18n';
import StorageRangeOptions from '@/views/SettingsView/components/DataManagement/components/StorageRangeOptions.vue';

let wrapper: VueWrapper | undefined;

function control(suffix: string) {
    const element = document.querySelector<HTMLElement>(
        `[data-testid="storage-range-activity-${suffix}"]`
    );
    expect(element, suffix).not.toBeNull();
    return element!;
}

async function openPicker() {
    control('trigger').click();
    await flushPromises();
    return control('content');
}

async function chooseDay(day: string) {
    const element = control('content').querySelector<HTMLElement>(
        `[data-value="${day}"]:not([data-outside-view])`
    );
    expect(element, day).not.toBeNull();
    element!.focus();
    element!.click();
    await flushPromises();
}

function mountPicker(value = { value: 'all', start: '', end: '' }) {
    wrapper = mount(StorageRangeOptions, {
        attachTo: document.body,
        props: {
            value,
            name: 'activity',
            label: 'Logs',
            disabled: false,
            invalid: false,
            options: ['all', '7', '30', 'custom'],
        },
    });
    return wrapper;
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 26, 12));
    setLocale('en-US');
});

afterEach(async () => {
    wrapper?.unmount();
    await vi.runOnlyPendingTimersAsync();
    vi.useRealTimers();
    setLocale('zh-CN');
});

describe('given a cleanup time range with quick choices and a calendar', () => {
    it('user opens the picker then sees populated quick buttons beside the custom calendar and applies one immediately', async () => {
        const view = mountPicker();
        const content = await openPicker();
        expect(
            [...content.querySelectorAll('[data-preset]')].map((button) =>
                button.textContent?.trim()
            )
        ).toEqual(['All time', '7+ days', '30+ days']);
        expect(control('30').getAttribute('aria-label')).toBe('Older than 30 days');
        expect(content.querySelector('[data-value="2026-11-26"]')).not.toBeNull();
        expect(control('all').getAttribute('aria-pressed')).toBe('true');
        control('30').click();
        await flushPromises();
        expect(view.emitted('change')).toEqual([[{ value: '30', start: '', end: '' }]]);
        expect(document.querySelector('[data-testid="storage-range-activity-content"]')).toBeNull();
    });

    it('user starts a custom range then dismisses it and retains the previous committed range', async () => {
        const view = mountPicker({ value: '30', start: '', end: '' });
        await openPicker();
        await chooseDay('2026-11-10');
        expect(view.emitted('change')).toBeUndefined();
        document.activeElement!.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        );
        await flushPromises();
        expect(control('trigger').textContent).toContain('Older than 30 days');
        expect(document.querySelector('[data-testid="storage-range-activity-content"]')).toBeNull();
        await openPicker();
        expect(control('content').querySelector('[data-selection-start]')).toBeNull();
    });

    it('user selects dates in reverse order then commits the ordered range and closes the calendar', async () => {
        const view = mountPicker();
        await openPicker();
        await chooseDay('2026-11-20');
        expect(view.emitted('change')).toBeUndefined();
        await chooseDay('2026-11-10');
        expect(view.emitted('change')).toEqual([
            [{ value: 'custom', start: '2026-11-10', end: '2026-11-20' }],
        ]);
        expect(document.querySelector('[data-testid="storage-range-activity-content"]')).toBeNull();
    });

    it('user selects the same day twice then commits a single-day range', async () => {
        const view = mountPicker();
        await openPicker();
        await chooseDay('2026-11-10');
        await chooseDay('2026-11-10');
        expect(view.emitted('change')).toEqual([
            [{ value: 'custom', start: '2026-11-10', end: '2026-11-10' }],
        ]);
    });

    it('user changes month without selecting dates then leaves the deletion scope unchanged', async () => {
        const view = mountPicker();
        await openPicker();
        control('previous-month').click();
        await flushPromises();
        expect(control('content').querySelector('[data-value="2026-10-15"]')).not.toBeNull();
        expect(view.emitted('change')).toBeUndefined();
    });

    it('user reaches a disabled range control then cannot open it or change the range', async () => {
        const view = mountPicker();
        await view.setProps({ disabled: true });
        control('trigger').click();
        await flushPromises();
        expect(document.querySelector('[data-testid="storage-range-activity-content"]')).toBeNull();
        expect(view.emitted('change')).toBeUndefined();
    });
});
