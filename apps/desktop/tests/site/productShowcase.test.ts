import { describe, expect, it } from 'vitest';

import { productScenes, renderProductConversation } from '../../../site/src/data/productScenes';

function viewScene(index: number) {
    const container = document.createElement('div');
    container.innerHTML = renderProductConversation(productScenes[index]!);
    return container;
}

describe('user opens a website product example', () => {
    it('user sees the complete clipboard question and answer without waiting for playback', () => {
        const view = viewScene(0);

        expect(view.textContent).toContain('这条对我方意味着什么？');
        expect(view.textContent).toContain('过去 12 个月付过的钱');
        expect(view.textContent).toContain('建议把上限改成年度合同总额');
    });

    it('user sees the screenshot attached to the question and its completed explanation', () => {
        const view = viewScene(1);

        expect(view.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe('图表截图');
        expect(view.textContent).toContain('这张图说明了什么？');
        expect(view.textContent).toContain('6 月见顶（48 万）');
    });

    it('user sees the referenced file and all four weeks in the rendered sales chart', () => {
        const view = viewScene(2);

        expect(view.textContent).toContain('销售数据-11月.xlsx');
        expect(view.querySelector('.tool-call-log-line')?.textContent).toBe(
            '已读取销售数据-11月.xlsx(0.4s)'
        );
        expect(view.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe(
            '四周销售额趋势图'
        );
        expect(view.textContent).toContain('第 46 周环比');
    });

    it('user sees the completed webpage summary when choosing the browser example', () => {
        const view = viewScene(3);

        expect(view.querySelector('.tool-call-log-verb')?.textContent).toBe('已读取');
        expect(view.textContent).toContain('example.com/remote-work');
        expect(view.textContent).toContain('混合办公成了默认选项');
        expect(view.textContent).toContain('新人融入的时间变长了');
    });

    it('user sees a supplied question as text even when it contains HTML', () => {
        const view = document.createElement('div');
        view.innerHTML = renderProductConversation({
            ...productScenes[0]!,
            question: '<script>window.invalid = true</script>',
        });

        expect(view.textContent).toContain('<script>window.invalid = true</script>');
        expect(view.querySelector('script')).toBeNull();
    });
});
