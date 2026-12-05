import type { Meta, StoryObj } from '@storybook/vue3-vite';

import SkillScopeBadge from '@/components/SkillScopeBadge.vue';
import { Button } from '@/components/ui/button';
import { setLocale, t } from '@/i18n';
import PrivacyProtectionRecords from '@/views/SettingsView/components/PrivacyFilter/PrivacyProtectionRecords.vue';

import { providePreviewCapabilities } from '../search-view/previewDeps';

export default { title: 'Views/Settings/Load More Review' } satisfies Meta;

// Retain the approved before/after comparison using the production Button variants.
export const Comparison: StoryObj = {
    render: () => ({
        components: { Button },
        setup() {
            setLocale('zh-CN');
            return { t };
        },
        template: `
            <main class="bg-background p-8 font-serif text-text-primary">
                <h1 class="mb-6 text-xl font-semibold">加载更多 · 样式对比</h1>
                <div class="grid grid-cols-2 gap-6">
                    <section v-for="proposed in [false, true]" :key="String(proposed)" class="min-w-0">
                        <h2 class="mb-3 text-base font-medium">{{ proposed ? '已采用' : '调整前' }}</h2>
                        <div class="space-y-4 rounded-panel bg-card p-5">
                            <section class="space-y-3">
                                <h3 class="text-sm text-text-secondary">内置工具 / MCP 日志</h3>
                                <div class="flex items-center justify-between border-b border-border-subtle pb-3 text-sm">
                                    <span>Bash</span><span class="text-text-tertiary">19:47</span>
                                </div>
                                <div class="flex justify-center py-2">
                                    <Button variant="outline-neutral">{{ t('common.loadMore') }}</Button>
                                </div>
                            </section>
                            <section class="space-y-3 border-t border-border-subtle pt-4">
                                <h3 class="text-sm text-text-secondary">隐私保护记录</h3>
                                <div class="rounded-card border border-border-subtle p-3 text-sm text-text-secondary">保护 3 条</div>
                                <div class="flex justify-center py-2">
                                    <Button :variant="proposed ? 'outline-neutral' : 'ghost'" size="sm">{{ t('settings.privacyFilter.records.more') }}</Button>
                                </div>
                            </section>
                            <section class="space-y-3 border-t border-border-subtle pt-4">
                                <h3 class="text-sm text-text-secondary">存储项目列表</h3>
                                <div class="flex items-center justify-between text-sm text-text-secondary"><span>会话记录</span><span>12 KB</span></div>
                                <div class="flex h-12 items-center justify-center">
                                    <Button v-if="proposed" variant="outline-neutral">{{ t('settings.storage.items.more') }}</Button>
                                    <Button v-else variant="link" size="sm" class="h-auto px-3 py-0 text-caption font-normal text-muted-foreground">{{ t('settings.storage.items.more') }}</Button>
                                </div>
                            </section>
                        </div>
                    </section>
                </div>
            </main>`,
    }),
};

export const SkillScopes: StoryObj = {
    render: () => ({
        components: { SkillScopeBadge },
        setup() {
            setLocale('zh-CN');
        },
        template: `<div class="flex items-center gap-3 bg-card p-8 font-serif"><h2 class="text-lg font-semibold">browser-control</h2><SkillScopeBadge :skill="{ scope: 'shared' }" /><SkillScopeBadge :skill="{ scope: 'app' }" /><SkillScopeBadge :skill="{ builtIn: true }" /></div>`,
    }),
};

export const RecordExpansion: StoryObj = {
    render: () => ({
        components: { PrivacyProtectionRecords },
        setup() {
            setLocale('zh-CN');
            providePreviewCapabilities({
                getRecords: async () => [
                    {
                        id: 'preview-record',
                        createdAt: Date.now(),
                        mode: 'rules',
                        outcome: 'protected',
                        maskedCount: 1,
                        categories: [{ kind: 'email', count: 1 }],
                    },
                ],
                getDetailRecordIds: async () => ['preview-record'],
                findSessionTitles: async () => [],
                onRecordsChanged: async () => () => {},
                getRecordDetails: async () => ({
                    values: [
                        {
                            kind: 'email',
                            original: 'demo@example.test',
                            placeholder: '{{EMAIL_0123456789abcdef}}',
                            count: 1,
                        },
                    ],
                    texts: ['Contact {{EMAIL_0123456789abcdef}} for the project.'],
                    truncated: false,
                }),
            });
        },
        template: `<div class="bg-card p-6"><PrivacyProtectionRecords :disabled="false" /></div>`,
    }),
};
