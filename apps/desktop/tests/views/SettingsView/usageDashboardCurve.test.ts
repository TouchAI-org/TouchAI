// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.
import type { UsageLiveTurn, UsageSummary, UsageTrendPoint } from '@database/queries/usageStats';
import { emit } from '@tauri-apps/api/event';
import { createTestWindowPresentation } from '@tests/utils/windowPresentation';
import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { beforeEach as beforePresentation } from 'vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppEvent, type SessionTaskUsageProgressEvent } from '@/app/api/usage/events';
import { setLocale } from '@/i18n';
import UsageDashboard from '@/views/SettingsView/components/Usage/components/UsageDashboard.vue';

const summary: UsageSummary = {
    requestCount: 6,
    sessionCount: 2,
    activeDayCount: 1,
    totalDurationMs: 120_000,
    firstRequestAt: '2026-05-01 00:00:00',
    successCount: 5,
    totalCostMicros: 1_500_000,
    unpricedCount: 0,
    inputTokens: 600,
    outputTokens: 100,
    cacheReadTokens: 9400,
    cacheWriteTokens: 0,
    reasoningTokens: 50,
    realTotalTokens: 10_100,
    cacheHitRate: 0.94,
    successRate: 0.83,
    meanTtftMs: 850,
    meanFirstTextMs: 1200,
    meanDurationMs: 1000,
    decodeSpeed: 12.5,
};

const trend: UsageTrendPoint[] = [
    {
        key: '2026-05-01 10:00:00',
        requests: 3,
        tokens: 600,
        costMicros: 0,
        segments: [{ groupId: null, name: 'gpt-5', requests: 3, tokens: 600, costMicros: 0 }],
    },
    {
        key: '2026-05-01 11:00:00',
        requests: 3,
        tokens: 1200,
        costMicros: 0,
        segments: [{ groupId: null, name: 'gpt-5', requests: 3, tokens: 1200, costMicros: 0 }],
    },
];

function progressEvent(
    overrides: Partial<SessionTaskUsageProgressEvent> = {}
): SessionTaskUsageProgressEvent {
    return {
        taskId: 'task-1',
        outputTokens: 400,
        tokensPerSecond: 40,
        estimatedCostMicros: null,
        elapsedMs: 5000,
        ttftMs: null,
        modelName: 'gpt-5',
        streaming: true,
        ...overrides,
    } as SessionTaskUsageProgressEvent;
}

function mountDashboard(overrides: Record<string, unknown> = {}) {
    return mount(UsageDashboard, {
        attachTo: document.body,
        props: {
            summary,
            trend,
            bucket: 'hour',
            bucketMs: 3_600_000,
            liveTurns: [] as UsageLiveTurn[],
            range: { preset: '7d', from: '2026-05-01 00:00:00', to: '2026-05-08 00:00:00' },
            ...overrides,
        },
        global: { stubs: { AppIcon: true } },
    });
}

enableAutoUnmount(afterEach);

beforeEach(() => {
    setLocale('zh-CN');
});

afterEach(() => {
    vi.clearAllMocks();
});

describe('user watches the usage curve', () => {
    it('user sees the curve drawn from the history with the mean speed while idle', async () => {
        const wrapper = mountDashboard();
        await flushPromises();

        expect(wrapper.find('[data-testid="settings-usage-dashboard"] svg path').exists()).toBe(
            true
        );
        expect(wrapper.text()).toContain('12.5');
        expect(wrapper.text()).toContain('平均速度');
        expect(wrapper.text()).toContain('2 个会话');
        wrapper.unmount();
    });

    it('user sees a flat line instead of a blank plot when the range has no points', async () => {
        const wrapper = mountDashboard({ trend: [] });
        await flushPromises();

        expect(wrapper.find('[data-testid="settings-usage-dashboard"] svg').exists()).toBe(true);
        wrapper.unmount();
    });

    it('user reads a point value by moving the pointer over the curve', async () => {
        const wrapper = mountDashboard();
        await flushPromises();
        const svg = wrapper.get('[data-testid="settings-usage-dashboard"] svg');

        Object.defineProperty(svg.element, 'getBoundingClientRect', {
            value: () => ({ left: 0, width: 400, top: 0, height: 96 }),
        });
        svg.element.dispatchEvent(new PointerEvent('pointermove', { clientX: 400, bubbles: true }));
        await flushPromises();

        const tooltip = new DOMWrapper(document.body).get('[data-testid="usage-curve-tooltip"]');
        expect(tooltip.text()).toContain('tok/s');
        wrapper.unmount();
    });

    it('user steps through the curve with the arrow keys and dismisses the readout with Escape', async () => {
        const wrapper = mountDashboard();
        await flushPromises();
        const svg = wrapper.get('[data-testid="settings-usage-dashboard"] svg');

        await svg.trigger('keydown', { key: 'ArrowLeft' });
        await flushPromises();
        expect(document.querySelector('[data-testid="usage-curve-tooltip"]')).not.toBeNull();

        await svg.trigger('keydown', { key: 'Escape' });
        await flushPromises();
        expect(document.querySelector('[data-testid="usage-curve-tooltip"]')).toBeNull();
        wrapper.unmount();
    });

    it('user sees the live speed and the live window while a turn streams', async () => {
        vi.useFakeTimers();
        try {
            const wrapper = mountDashboard();
            await flushPromises();

            await emit(AppEvent.SESSION_TASK_USAGE_PROGRESS, progressEvent());
            await flushPromises();
            await vi.advanceTimersByTimeAsync(400);

            expect(wrapper.text()).toContain('实时速度');
            expect(wrapper.text()).toContain('最近 15 秒');
            expect(wrapper.text()).toContain('40.0');
            expect(wrapper.text()).toContain('1 个会话');
            wrapper.unmount();
        } finally {
            vi.useRealTimers();
        }
    });

    it('user is told which task to keep refreshing while a turn streams', async () => {
        const wrapper = mountDashboard();
        await flushPromises();

        await emit(AppEvent.SESSION_TASK_USAGE_PROGRESS, progressEvent({ streaming: false }));
        await flushPromises();

        expect(wrapper.emitted('track-tasks')).toEqual([[['task-1']]]);
        wrapper.unmount();
    });

    it('user sees an estimated total when some turns were never priced', async () => {
        const wrapper = mountDashboard({
            summary: { ...summary, unpricedCount: 2, totalCostMicros: 3_000_000 },
        });
        await flushPromises();

        expect(wrapper.get('[data-testid="settings-usage-card-cost"]').text()).toContain('≥');
        expect(wrapper.get('[data-testid="settings-usage-card-cost"]').text()).toContain(
            '2 次调用未定价'
        );
        wrapper.unmount();
    });

    it('user always sees the reasoning metric, reading zero when none was reported', async () => {
        // The metric card is always rendered so the fixed seven-column grid never leaves a
        // blank cell on the right. Zero reads as "none reported", which is more honest than
        // silently dropping the metric when a provider does not return reasoning tokens.
        const withReasoning = mountDashboard();
        await flushPromises();
        expect(withReasoning.find('[data-testid="settings-usage-metric-reasoning"]').exists()).toBe(
            true
        );
        withReasoning.unmount();

        const withoutReasoning = mountDashboard({ summary: { ...summary, reasoningTokens: 0 } });
        await flushPromises();
        const card = withoutReasoning.find('[data-testid="settings-usage-metric-reasoning"]');
        expect(card.exists()).toBe(true);
        expect(card.text()).toContain('0');
        withoutReasoning.unmount();
    });

    it('user sees the failure rate of the period, not a perfect score', async () => {
        const wrapper = mountDashboard();
        await flushPromises();

        expect(wrapper.get('[data-testid="settings-usage-card-requests"]').text()).toContain(
            '83.0%'
        );
        wrapper.unmount();
    });

    it('user sees a dash instead of a speed when nothing was measured', async () => {
        const wrapper = mountDashboard({ summary: { ...summary, decodeSpeed: null } });
        await flushPromises();

        expect(wrapper.text()).toContain('—');
        wrapper.unmount();
    });

    it('user sees zeros instead of stale values before the first load finishes', async () => {
        const wrapper = mountDashboard({ summary: null });
        await flushPromises();

        expect(wrapper.get('[data-testid="settings-usage-card-cost"]').text()).toContain('0.00');
        expect(wrapper.get('[data-testid="settings-usage-card-requests"]').text()).toContain('0');
        expect(wrapper.find('[data-testid="settings-usage-metric-rpm"]').exists()).toBe(false);
        wrapper.unmount();
    });
});

beforePresentation(async () => {
    (await createTestWindowPresentation('settings')).install();
});
