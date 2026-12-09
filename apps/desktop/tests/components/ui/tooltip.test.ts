// Copyright (c) 2026. 千诚. Licensed under GPL v3.

/**
 * ui/Tooltip 的基础行为测试。
 *
 * jsdom 不驱动真实的 pointer/hover 时序，reka-ui 的 content 显隐依赖
 * pointerenter + 定时器，在 jsdom 里不稳定。因此这里只锁定两件能被可靠
 * 断言的事：
 *   1. as-child 的触发元素保持原标签，不被额外 DOM 包裹
 *   2. TooltipContent 的样式类固定（这是迁移后唯一的视觉契约）
 *
 * 真实的悬停显示行为由 e2e 覆盖，不在单测里假装验证。
 */
import { Tooltip, TooltipContent, TooltipTrigger } from '@components/ui/tooltip';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { TooltipProvider } from 'reka-ui';
import { afterEach, describe, expect, it } from 'vitest';

enableAutoUnmount((dispose) =>
    afterEach(() => {
        dispose();
        document.body.innerHTML = '';
    })
);

describe('user hovers for a tooltip', () => {
    it('user without hint text keeps the trigger inert and unchanged', () => {
        const wrapper = mount({
            components: { Tooltip },
            template: `
                <Tooltip as-child>
                    <button type="button" data-testid="plain-trigger">refresh</button>
                </Tooltip>
            `,
        });

        const trigger = wrapper.get('[data-testid="plain-trigger"]');
        expect(trigger.element.tagName).toBe('BUTTON');
        expect(trigger.attributes('aria-description')).toBeUndefined();
        expect(trigger.attributes('data-tooltip-state')).toBeUndefined();
    });

    it('user as-child 的触发元素保持原有标签', () => {
        const wrapper = mount({
            components: { Tooltip, TooltipTrigger },
            template: `
                <Tooltip text="提示">
                    <TooltipTrigger as-child>
                        <button type="button" data-testid="trigger">hover me</button>
                    </TooltipTrigger>
                </Tooltip>
            `,
        });

        const trigger = wrapper.get('[data-testid="trigger"]');
        expect(trigger.element.tagName).toBe('BUTTON');
    });

    it('user can place a hint beside the trigger', () => {
        const wrapper = mount({
            components: { Tooltip },
            template: `
                <Tooltip as-child text="提示" side="right" :open="true">
                    <button type="button">hover me</button>
                </Tooltip>
            `,
        });

        expect(wrapper.findComponent({ name: 'UiTooltipContent' }).props('side')).toBe('right');
    });

    it('user content 携带项目既有的卡片样式', async () => {
        const wrapper = mount(
            {
                components: { Tooltip, TooltipContent, TooltipTrigger, TooltipProvider },
                template: `
                    <Tooltip :open="true" :delay-duration="0">
                        <TooltipTrigger as-child>
                            <button type="button" data-testid="trigger">x</button>
                        </TooltipTrigger>
                        <TooltipContent force-mount>内容文本</TooltipContent>
                    </Tooltip>
                `,
            },
            { attachTo: document.body }
        );

        await flushPromises();

        /*
         * reka-ui 把 role="tooltip" 放在一个 sr-only 的 <span> 上（供屏幕阅读器），
         * 实际可见的卡片是它的父元素，class 在父元素上。
         */
        const srOnly = document.querySelector('[role="tooltip"]');
        expect(srOnly).not.toBeNull();
        const content = srOnly?.parentElement;
        expect(content).not.toBeNull();

        const classes = Array.from(content?.classList ?? []);
        for (const expected of [
            'rounded-control',
            'border',
            'border-tooltip-border',
            'bg-tooltip',
            'px-2.5',
            'py-1.5',
            'text-xs',
            'leading-5',
            'text-tooltip-foreground',
            'shadow-tooltip',
        ]) {
            expect(classes, `缺少 ${expected}；实际 class: ${classes.join(' ')}`).toContain(
                expected
            );
        }
        expect(content?.textContent).toContain('内容文本');
        wrapper.unmount();
    });
});
