// Copyright (c) 2026. 千诚. Licensed under GPL v3.

/**
 * ui/CodeBlock 的行为测试。
 *
 * 工具参数、Bash 命令/输出、审批命令共用这一个代码区域；它自身是通栏的，
 * 卡片表面由 ui/ToolPanel 提供。
 */
import CodeBlock from '@components/ui/code-block/CodeBlock.vue';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

describe('user sees a code area inside a tool card', () => {
    it('user sees one full-width code surface', () => {
        const wrapper = mount(CodeBlock, {
            slots: { default: '<pre>$ pnpm test</pre>' },
        });

        expect(wrapper.attributes('data-slot')).toBe('code-block');
        expect(wrapper.text()).toContain('$ pnpm test');
        expect(wrapper.classes().sort()).toMatchSnapshot();
    });

    it('user gets the shared code fill, not a second card', () => {
        const wrapper = mount(CodeBlock);

        expect(wrapper.classes()).toContain('code-block');
        expect(wrapper.find('[data-slot="card"]').exists()).toBe(false);
    });

    it('user can pass layout classes without changing the surface', () => {
        const wrapper = mount(CodeBlock, { props: { class: 'mt-2' } });

        expect(wrapper.classes()).toContain('code-block');
        expect(wrapper.classes()).toContain('mt-2');
    });
});
