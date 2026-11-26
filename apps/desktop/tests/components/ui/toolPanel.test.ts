// Copyright (c) 2026. 千诚. Licensed under GPL v3.

/**
 * ui/ToolPanel 的行为测试。
 *
 * 普通工具调用、Bash 和已处理的审批共用这一个面板；这里锁定头部结构、
 * 状态/时长插槽以及展开事件，避免三个调用点又各自长出一套。
 */
import ToolPanel from '@components/ui/tool-panel/ToolPanel.vue';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

const mountPanel = (props: Record<string, unknown> = {}) =>
    mount(ToolPanel, {
        props: {
            title: 'read_file',
            icon: 'wrench',
            expanded: false,
            ...props,
        },
        slots: { body: '<p class="panel-body">output</p>' },
        attachTo: document.body,
    });

describe('user sees a tool panel', () => {
    it('user sees one header with the tool, status and duration', () => {
        const wrapper = mountPanel({
            statusText: '完成',
            tone: 'success',
            duration: '184ms',
        });

        const toggle = wrapper.get('button');
        expect(toggle.attributes('aria-expanded')).toBe('false');
        expect(wrapper.text()).toContain('read_file');
        expect(wrapper.text()).toContain('完成');
        expect(wrapper.text()).toContain('184ms');
        expect(wrapper.find('.panel-body').exists()).toBe(false);
    });

    it('user expands the body from the header', async () => {
        const wrapper = mountPanel();
        await wrapper.get('button').trigger('click');

        expect(wrapper.emitted('update:expanded')?.[0]).toEqual([true]);
    });

    it('user sees the body once the panel is open', () => {
        const wrapper = mountPanel({ expanded: true });

        expect(wrapper.get('button').attributes('aria-expanded')).toBe('true');
        expect(wrapper.get('.panel-body').text()).toBe('output');
    });

    it('user sees the call-site hooks passed by tool, bash and approval', () => {
        const wrapper = mountPanel({
            toggleClass: 'tool-call-log-button',
            statusClass: 'tool-call-bash-status-text tool-call-bash-status--completed',
            durationClass: 'tool-call-log-duration tool-call-bash-panel-header-duration',
            statusText: '成功',
            duration: '2s',
        });

        expect(wrapper.get('button').classes()).toContain('tool-call-log-button');
        expect(wrapper.find('.tool-call-bash-status-text').exists()).toBe(true);
        expect(wrapper.get('.tool-call-log-duration').text()).toBe('2s');
    });

    it('user gets a warning icon tinted by the call site without a new variant', () => {
        const wrapper = mountPanel({
            icon: 'exclamation-triangle',
            style: '--tool-panel-icon: red',
        });

        expect(wrapper.find('.tool-panel__icon').exists()).toBe(true);
    });
});
