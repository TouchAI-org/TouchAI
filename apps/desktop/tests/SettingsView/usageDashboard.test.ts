// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3

import type { UsageSummary } from '@database/queries/usageStats';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { setLocale } from '@/i18n';
import UsageDashboard from '@/views/SettingsView/components/Usage/components/UsageDashboard.vue';

const summary: UsageSummary = {
    requestCount: 6,
    sessionCount: 2,
    activeDayCount: 7,
    totalDurationMs: (188 * 60 + 7) * 60_000,
    firstRequestAt: '2026-05-01 00:00:00',
    successCount: 6,
    totalCostMicros: 1_500_000,
    unpricedCount: 0,
    inputTokens: 600,
    outputTokens: 100,
    cacheReadTokens: 9400,
    cacheWriteTokens: 0,
    reasoningTokens: 50,
    realTotalTokens: 10_100,
    cacheHitRate: 0.94,
    successRate: 1,
    meanTtftMs: 850,
    meanFirstTextMs: 1200,
    meanDurationMs: 1000,
    decodeSpeed: 10,
};

const wrappers: ReturnType<typeof mount>[] = [];

function mountDashboard(value: UsageSummary = summary) {
    const wrapper = mount(UsageDashboard, {
        props: {
            summary: value,
            trend: [],
            bucket: 'day',
            bucketMs: 86_400_000,
            liveTurns: [],
            range: { preset: '7d', from: '2026-05-01 00:00:00', to: '2026-05-08 00:00:00' },
        },
        global: { stubs: { AppIcon: true } },
    });
    wrappers.push(wrapper);
    return wrapper;
}

beforeEach(() => setLocale('zh-CN'));
afterEach(() => wrappers.splice(0).forEach((wrapper) => wrapper.unmount()));

describe('user reads the usage dashboard', () => {
    it('user pairs cache read with hit rate and active duration with distinct active days', async () => {
        const wrapper = mountDashboard();
        await flushPromises();

        expect(wrapper.findAll('[data-testid^="settings-usage-card-"]')).toHaveLength(6);
        const cache = wrapper.get('[data-testid="settings-usage-card-cacheRead"]');
        expect(cache.text()).toContain('缓存读取');
        // Chinese uses 千/万/亿; 9400 falls into the 千 step.
        expect(cache.text()).toContain('9.4');
        expect(cache.text()).toContain('千');
        expect(cache.text()).toContain('命中率 94.0%');

        const activity = wrapper.get('[data-testid="settings-usage-card-activity"]');
        expect(activity.text()).toContain('活跃时长');
        expect(activity.text()).toMatch(/188\s*小时\s*7\s*分/);
        expect(activity.text()).toContain('共 7 天');
        expect(activity.attributes('aria-description')).toContain('耗时之和');
        expect(activity.attributes('title')).toBeUndefined();

        const ttft = wrapper.get('[data-testid="settings-usage-metric-ttft"]');
        expect(ttft.text()).toContain('平均首字');
        expect(ttft.text()).toContain('850ms');
        expect(ttft.attributes('title')).toBeUndefined();
        expect(ttft.attributes('data-tooltip-state')).toBeUndefined();
        const firstText = wrapper.get('[data-testid="settings-usage-metric-ttftP90"]');
        expect(firstText.attributes('title')).toBeUndefined();
        expect(firstText.attributes('data-tooltip-state')).toBeUndefined();
        expect(wrapper.find('[data-testid="settings-usage-metric-cacheRead"]').exists()).toBe(
            false
        );
        expect(wrapper.find('[data-testid="settings-usage-metric-cacheRate"]').exists()).toBe(
            false
        );
    });

    it('user updates the paired values when the filtered summary changes', async () => {
        const wrapper = mountDashboard();
        await wrapper.setProps({
            summary: {
                ...summary,
                activeDayCount: 1,
                totalDurationMs: 3000,
                cacheReadTokens: 0,
                cacheHitRate: 0,
            },
        });

        expect(wrapper.get('[data-testid="settings-usage-card-activity"]').text()).toMatch(
            /3\s*秒/
        );
        expect(wrapper.get('[data-testid="settings-usage-card-activity"]').text()).toContain(
            '共 1 天'
        );
        expect(wrapper.get('[data-testid="settings-usage-card-cacheRead"]').text()).toContain(
            '命中率 0.0%'
        );
    });

    it('user derives mean RPM from active minutes so it stays informative', async () => {
        const wrapper = mountDashboard({
            ...summary,
            requestCount: 60,
            totalDurationMs: 600_000,
        });
        await flushPromises();

        // 60 次请求 / 10 分钟活跃 = 6.0 RPM；用日历跨度算只会得到接近 0 的数字
        expect(wrapper.get('[data-testid="settings-usage-metric-rpm"]').text()).toContain('6.0');

        await wrapper.setProps({ summary: { ...summary, requestCount: 0 } });
        expect(wrapper.get('[data-testid="settings-usage-metric-rpm"]').text()).toContain('—');

        await wrapper.setProps({ summary: { ...summary, totalDurationMs: 0 } });
        expect(wrapper.get('[data-testid="settings-usage-metric-rpm"]').text()).toContain('—');
    });

    it('user sees the units and supporting labels together', async () => {
        setLocale('en-US');
        const wrapper = mountDashboard();
        await flushPromises();

        const cache = wrapper.get('[data-testid="settings-usage-card-cacheRead"]');
        expect(cache.text()).toContain('Cache read');
        expect(cache.text()).toContain('Hit rate 94.0%');
        const activity = wrapper.get('[data-testid="settings-usage-card-activity"]');
        expect(activity.text()).toContain('Active time');
        expect(activity.text()).toMatch(/188\s*h\s*7\s*m/);
        expect(activity.text()).toContain('7 active days');
        await wrapper.setProps({ summary: { ...summary, activeDayCount: 1 } });
        expect(activity.text()).toContain('1 active day');
        expect(activity.text()).not.toContain('1 active days');
    });

    it('always renders all seven secondary metrics so the grid has no gap', async () => {
        /*
         * The reasoning block used to be omitted when the provider reported zero
         * reasoning tokens. The grid is a fixed seven columns, so omitting one left
         * an empty card on the right — visible as a blank box in the usage panel.
         *
         * Asserting the count rather than the grid class: the count is the
         * invariant, and it holds regardless of how the columns are declared.
         */
        const wrapper = mountDashboard({ ...summary, reasoningTokens: 0 });
        await flushPromises();

        const blocks = wrapper.findAll('[data-testid^="settings-usage-metric-"]');
        expect(blocks).toHaveLength(7);
        expect(wrapper.find('[data-testid="settings-usage-metric-reasoning"]').exists()).toBe(true);
    });
});
