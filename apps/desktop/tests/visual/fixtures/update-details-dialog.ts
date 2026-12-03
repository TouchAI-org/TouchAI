import { createApp, h } from 'vue';

import { productAnalyticsApiKey } from '@/app/api/analytics/product';
import { setLocale } from '@/i18n';
import type { ResultAction } from '@/modules/analytics/productInteractions';
import type { ProductAnalytics } from '@/modules/analytics/public';
import UpdateDetailsDialog from '@/views/SettingsView/components/General/UpdateDetailsDialog.vue';

export function mountUpdateDetailsDialog(releaseNotes: string) {
    setLocale('zh-CN');
    const root = document.createElement('div');
    document.body.append(root);
    const app = createApp({
        render: () =>
            h(UpdateDetailsDialog, {
                title: '版本更新',
                version: '1.3.0-beta.5',
                channel: '测试版',
                publishedAt: '2026-11-29T00:00:00.000Z',
                hasUpdate: true,
                releaseNotes,
                actionText: '正在下载 42%',
                busy: true,
                downloadProgress: 42,
                packageSizeBytes: 19_900_023,
                downloadKind: 'delta',
            }),
    });
    app.provide(productAnalyticsApiKey, {
        runResultAction: async <T>(_action: ResultAction, run: () => Promise<T>) => run(),
    } as unknown as ProductAnalytics);
    app.mount(root);
}
