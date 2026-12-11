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
    document.documentElement.style.removeProperty('--duration-quick-base');
});

describe('user copies content from a copy control', () => {
    it('user sees a loading icon while a slow copy runs and then the copied check', async () => {
        vi.useFakeTimers();
        document.documentElement.style.setProperty('--duration-quick-base', '150ms');
        let finish: (copied: boolean) => void = () => {};
        const copy = vi.fn(
            () =>
                new Promise<boolean>((resolve) => {
                    finish = resolve;
                })
        );
        const wrapper = renderCopyButton(copy);

        await wrapper.get('button').trigger('click');
        expect(wrapper.get('button').attributes('aria-busy')).toBe('true');
        expect(wrapper.find('[data-copy-state="copying"]').exists()).toBe(false);

        await vi.advanceTimersByTimeAsync(150);
        await nextTick();
        expect(wrapper.find('[data-copy-state="copying"]').exists()).toBe(true);
        expect(
            wrapper.get('[data-copy-state="copying"]').find('[data-icon="loading"]').exists()
        ).toBe(true);

        finish(true);
        await flushPromises();
        expect(wrapper.find('[data-copy-state="copying"]').exists()).toBe(false);
        expect(wrapper.get('button').attributes('aria-busy')).toBe('false');
        expect(wrapper.get('button').attributes('aria-label')).toBe('Copied');
        wrapper.unmount();
    });

    it('user sees the copied check without a loading flash when the copy finishes at once', async () => {
        vi.useFakeTimers();
        document.documentElement.style.setProperty('--duration-quick-base', '150ms');
        const copy = vi.fn().mockResolvedValue(true);
        const wrapper = renderCopyButton(copy);

        await wrapper.get('button').trigger('click');
        await flushPromises();

        await vi.advanceTimersByTimeAsync(150);
        await nextTick();
        expect(wrapper.find('[data-copy-state="copying"]').exists()).toBe(false);
        expect(wrapper.find('[data-copy-state="copied"]').exists()).toBe(true);
        wrapper.unmount();
    });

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
