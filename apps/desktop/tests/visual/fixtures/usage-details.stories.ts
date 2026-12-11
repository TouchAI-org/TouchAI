import type { Meta, StoryObj } from '@storybook/vue3-vite';

import type {
    ToolUsageSummary,
    UsageComposition as CompositionData,
    UsageHeatmapDay,
    UsageRankItem,
    UsageTrendPoint,
} from '@/app/api/usage/queries';
import { setLocale, t } from '@/i18n';
import UsageChart from '@/views/SettingsView/components/Usage/components/UsageChart.vue';
import UsageComposition from '@/views/SettingsView/components/Usage/components/UsageComposition.vue';
import UsageHeatmap from '@/views/SettingsView/components/Usage/components/UsageHeatmap.vue';
import UsageRanking from '@/views/SettingsView/components/Usage/components/UsageRanking.vue';
import UsageToolStats from '@/views/SettingsView/components/Usage/components/UsageToolStats.vue';

export default { title: 'Views/Settings/Usage details' } satisfies Meta;

export const Sections: StoryObj<{ state: 'mixed' | 'empty' | 'loading' | 'populated' }> = {
    args: { state: 'mixed' },
    render: (args) => ({
        components: { UsageChart, UsageComposition, UsageHeatmap, UsageRanking, UsageToolStats },
        setup() {
            setLocale('zh-CN');
            const empty = args.state === 'empty';
            const loading = args.state === 'loading';
            const populated = args.state === 'populated';
            const stats: ToolUsageSummary = populated
                ? {
                      totalCount: 1,
                      errorCount: 0,
                      distinctTools: 1,
                      meanDurationMs: 1000,
                      byTool: [
                          {
                              name: 'builtin__read',
                              kind: 'builtin',
                              count: 1,
                              errorCount: 0,
                              meanDurationMs: 1000,
                          },
                      ],
                  }
                : {
                      totalCount: 0,
                      errorCount: 0,
                      distinctTools: 0,
                      meanDurationMs: null,
                      byTool: [],
                  };
            const composition: CompositionData | null = loading
                ? null
                : {
                      tokens: populated
                          ? {
                                total: 14000,
                                segments: [{ key: 'output', value: 14000, estimated: false }],
                            }
                          : { total: 0, segments: [] },
                      timing: empty
                          ? { totalMs: 0, segments: [] }
                          : {
                                totalMs: 7400,
                                segments: [
                                    { key: 'reply', value: 2200, estimated: false },
                                    { key: 'wait', value: 5200, estimated: false },
                                ],
                            },
                      cacheReadShare: 0,
                  };
            const items: UsageRankItem[] =
                empty || loading
                    ? []
                    : [
                          {
                              id: 1,
                              name: 'auto/deepseek-v4.1-flash',
                              subtitle: null,
                              lastAt: null,
                              requests: 1,
                              tokens: 14000,
                              costMicros: 0,
                              unpricedCount: 0,
                              durationMs: 7400,
                          },
                      ];
            const points: UsageTrendPoint[] = populated
                ? [
                      {
                          key: '2026-12-11',
                          requests: 1,
                          tokens: 14000,
                          costMicros: 0,
                          segments: [
                              {
                                  groupId: 1,
                                  name: items[0]!.name,
                                  requests: 1,
                                  tokens: 14000,
                                  costMicros: 0,
                              },
                          ],
                      },
                  ]
                : [];
            const days: UsageHeatmapDay[] = populated
                ? [
                      {
                          day: new Date().toISOString().slice(0, 10),
                          hour: 9,
                          requests: 1,
                          tokens: 14000,
                          costMicros: 0,
                      },
                  ]
                : [];
            return { stats, composition, items, points, days, loading, t };
        },
        template: `<div data-testid="usage-details" class="settings-section-stack bg-canvas p-6">
            <UsageChart :points="points" bucket="day" dimension="model" />
            <UsageComposition :composition="composition" />
            <UsageToolStats :stats="stats" :loading="loading" />
            <UsageRanking :title="t('settings.usage.ranking.modelTitle')" :items="items" metric="tokens" :loading="loading" />
            <UsageRanking :title="t('settings.usage.ranking.sessionTitle')" :items="items.map(item => ({ ...item, name: '你能干什么' }))" metric="duration" supports-duration :loading="loading" />
            <UsageHeatmap :days="days" />
        </div>`,
    }),
};
