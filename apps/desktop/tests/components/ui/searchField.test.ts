// Copyright (c) 2026. 千诚. Licensed under GPL v3.

/**
 * ui/SearchField 的 class 快照与行为测试。
 *
 * 会话历史与模型列表顶部原本是两份逐字相同的输入框标记。合并后要保证：
 * 属性落在真正的 <input> 上、值能双向同步、打开面板时能聚焦和全选。
 */
import SearchField from '@components/ui/search-field/SearchField.vue';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

const mountField = (props: Record<string, unknown> = {}) =>
    mount(SearchField, {
        props,
        attachTo: document.body,
    });

describe('user searches inside a popover', () => {
    it('user sees a search field with the shared card surface', () => {
        const wrapper = mountField();

        expect(wrapper.attributes('data-slot')).toBe('search-field');
        expect(wrapper.classes().sort()).toMatchSnapshot();
        expect(wrapper.get('input').attributes('type')).toBe('text');
    });

    it('user gets their query back as the field changes', async () => {
        const wrapper = mountField({ modelValue: '' });
        const input = wrapper.get('input');

        await input.setValue('design');

        expect(wrapper.emitted('update:modelValue')?.[0]).toEqual(['design']);
        expect(wrapper.emitted('input')).toHaveLength(1);
    });

    it('user gets the placeholder on the real input, not on the wrapper', () => {
        const wrapper = mountField({ placeholder: '搜索会话' });

        expect(wrapper.get('input').attributes('placeholder')).toBe('搜索会话');
        expect(wrapper.attributes('placeholder')).toBeUndefined();
    });

    it('user can type the attributes the popover passes down', () => {
        const wrapper = mount(SearchField, {
            attrs: { autocomplete: 'off', 'aria-label': '搜索' },
            attachTo: document.body,
        });

        expect(wrapper.get('input').attributes('autocomplete')).toBe('off');
        expect(wrapper.get('input').attributes('aria-label')).toBe('搜索');
    });

    it('user sees a field with no box or changing background while editing', () => {
        const wrapper = mountField();
        const classes = wrapper.classes();

        expect(classes.some((name) => name.startsWith('border'))).toBe(false);
        expect(classes).not.toContain('bg-card-sunken');
        expect(classes).not.toContain('hover:bg-row-hover');
        expect(classes).not.toContain('focus-within:bg-row-active');
        expect(wrapper.get('input').classes()).toContain('bg-transparent');
    });

    it('user gets the field focused and selected when the popover opens', async () => {
        const wrapper = mountField({ modelValue: 'previous query' });
        const input = wrapper.get('input').element as HTMLInputElement;

        (wrapper.vm as unknown as { focus: (options?: { preventScroll?: boolean }) => void }).focus(
            {
                preventScroll: true,
            }
        );
        (wrapper.vm as unknown as { select: () => void }).select();

        expect(document.activeElement).toBe(input);
        expect(input.selectionStart).toBe(0);
        expect(input.selectionEnd).toBe('previous query'.length);
    });
});
