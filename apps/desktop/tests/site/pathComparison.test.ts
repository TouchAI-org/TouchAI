import { describe, expect, it } from 'vitest';

import { comparisonPaths } from '../../../site/src/data/comparisonPaths';

describe('user compares two ways to ask AI', () => {
    it('user sees the nine-step usual path before the three-step TouchAI path', () => {
        expect(
            comparisonPaths.map((path) => ({
                title: path.title,
                steps: path.steps.map((step) => step.label),
            }))
        ).toEqual([
            {
                title: '通常的路径',
                steps: [
                    '切到浏览器',
                    '打开 AI 网页',
                    '新建对话',
                    '切回原窗口',
                    '复制内容',
                    '再切过去',
                    '粘贴',
                    '补充背景',
                    '提问',
                ],
            },
            {
                title: '用 TouchAI',
                steps: ['复制', '唤起', '提问'],
            },
        ]);
    });

    it('user sees the three window switches called out in the usual path', () => {
        expect(
            comparisonPaths[0]!.steps
                .filter((step) => step.switchesWindow)
                .map((step) => step.label)
        ).toEqual(['切到浏览器', '切回原窗口', '再切过去']);
    });

    it('user sees keyboard shortcuts for all three TouchAI steps', () => {
        expect(comparisonPaths[1]!.steps.map((step) => step.shortcut)).toEqual([
            ['Ctrl', 'C'],
            ['Alt', 'Space'],
            ['Enter'],
        ]);
    });
});
