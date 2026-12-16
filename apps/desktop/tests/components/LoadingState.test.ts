import LoadingState from '@components/LoadingState.vue';
import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it } from 'vitest';

import { setLocale } from '@/i18n';

describe('user waits for content', () => {
    beforeEach(() => {
        setLocale('zh-CN');
    });

    it('user sees the shared spinner with the supplied accessible label', () => {
        const wrapper = mount(LoadingState, {
            props: { message: '正在加载模型服务设置...' },
        });

        expect(wrapper.get('[role="status"]').attributes('aria-label')).toBe(
            '正在加载模型服务设置...'
        );
        wrapper.unmount();
    });

    it('user sees the default loading label without visible copy', () => {
        setLocale('en-US');
        const wrapper = mount(LoadingState);

        expect(wrapper.get('[role="status"]').attributes('aria-label')).toBe('Loading...');
        expect(wrapper.text()).toBe('');
        wrapper.unmount();
    });
});
