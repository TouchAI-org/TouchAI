import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import PasswordInput from '@/components/PasswordInput.vue';
import { setLocale } from '@/i18n';

vi.mock('@components/AppIcon.vue', () => ({
    default: {
        name: 'AppIcon',
        props: ['name'],
        template: '<span data-testid="app-icon" />',
    },
}));

vi.mock('@tauri-apps/api/window', () => ({
    getCurrentWindow: () => ({
        label: 'settings',
        close: vi.fn(),
        minimize: vi.fn(),
    }),
}));

describe('user reads the window chrome', () => {
    beforeEach(() => {
        setLocale('zh-CN');
    });

    it('user sees password visibility accessibility labels', async () => {
        setLocale('en-US');

        const wrapper = mount(PasswordInput, {
            props: {
                modelValue: '',
                placeholder: 'sk-...',
            },
        });
        const button = wrapper.get('button');

        expect(button.attributes('aria-label')).toBe('Show password');
        expect(button.attributes('title')).toBeUndefined();
        expect(button.attributes('data-tooltip-state')).toBeUndefined();

        await button.trigger('click');

        expect(button.attributes('aria-label')).toBe('Hide password');
    });
});
