import { Sonner } from '@components/ui/sonner';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'vue-sonner';

import { setLocale } from '@/i18n';

enableAutoUnmount(afterEach);
afterEach(() => toast.dismiss());

describe('notification presentation', () => {
    it('user given a notification host when a message arrives then can read its text in a live region', async () => {
        const wrapper = mount(Sonner, { attachTo: document.body });
        toast.success('Settings saved');
        await flushPromises();

        expect(wrapper.find('[aria-live="polite"]').text()).toContain('Settings saved');
        expect(wrapper.find('[data-sonner-toast] svg').exists()).toBe(true);
    });

    it('user given a visible notification when activating its close control then no longer sees the message', async () => {
        setLocale('zh-CN');
        const wrapper = mount(Sonner, { attachTo: document.body });
        toast.error('Could not save');
        await flushPromises();
        await wrapper.get('button[aria-label="关闭"]').trigger('click');

        await vi.waitFor(() => expect(wrapper.find('[data-sonner-toast]').exists()).toBe(false));
    });
});
