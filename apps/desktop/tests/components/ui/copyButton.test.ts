import CopyButton from '@components/ui/copy-button/CopyButton.vue';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

const AppIconStub = {
    props: ['name'],
    template: '<svg :data-icon="name" />',
};

function renderCopyButton(copy: () => Promise<boolean>) {
    return mount(CopyButton, {
        props: {
            copy,
            copyLabel: 'Copy code',
            copiedLabel: 'Copied',
        },
        global: {
            stubs: {
                AppIcon: AppIconStub,
            },
        },
    });
}

afterEach(() => {
    vi.useRealTimers();
});

describe('user copies content from a copy control', () => {
    it('user sees copied feedback after success and sees copy again after two seconds', async () => {
        vi.useFakeTimers();
        const copy = vi.fn().mockResolvedValue(true);
        const wrapper = renderCopyButton(copy);

        await wrapper.get('button').trigger('click');
        await flushPromises();

        expect(copy).toHaveBeenCalledOnce();
        expect(wrapper.get('button').attributes('aria-label')).toBe('Copied');
        expect(wrapper.get('button').attributes('title')).toBeUndefined();
        expect(wrapper.get('button').attributes('data-tooltip-state')).toBeUndefined();
        expect(wrapper.get('[role="status"]').text()).toBe('Copied');

        await vi.advanceTimersByTimeAsync(1999);
        await nextTick();
        expect(wrapper.get('button').attributes('aria-label')).toBe('Copied');

        await vi.advanceTimersByTimeAsync(1);
        await nextTick();
        expect(wrapper.get('button').attributes('aria-label')).toBe('Copy code');
        expect(wrapper.get('[role="status"]').text()).toBe('');
        wrapper.unmount();
    });

    it('user keeps the copy state when the clipboard operation fails', async () => {
        const copy = vi.fn().mockResolvedValue(false);
        const wrapper = renderCopyButton(copy);

        await wrapper.get('button').trigger('click');
        await flushPromises();

        expect(copy).toHaveBeenCalledOnce();
        expect(wrapper.get('button').attributes('aria-label')).toBe('Copy code');
        expect(wrapper.get('[role="status"]').text()).toBe('');
        wrapper.unmount();
    });
});
