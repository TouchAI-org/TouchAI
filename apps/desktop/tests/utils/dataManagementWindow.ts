import { mockWindows } from '@tauri-apps/api/mocks';
import { config } from '@vue/test-utils';

import { analyticsPreferencesApiKey } from '@/app/api/analytics/preferences';
import { dataManagementApiKey } from '@/app/api/settings/dataManagement';
import { storageApiKey } from '@/app/api/settings/storage';
import { createDataManagementWindow } from '@/app/bootstrap/dataManagement';
import { assembleDataManagement } from '@/app/composition/dataManagement';
import { createStorageWindow } from '@/app/workflows/storage';

import { createTestAnalyticsWindow } from './analyticsWindow';
import { createSettingsWindowFixture } from './settingsWindow';
import { createTestWindowPresentation } from './windowPresentation';

export async function createDataManagementWindowFixture() {
    const settings = createSettingsWindowFixture({ label: 'settings' });
    mockWindows('main');
    const owner = assembleDataManagement({
        withStorageMaintenance: async (operation) => operation(),
    });
    const lifetime = new AbortController();
    const main = createDataManagementWindow({
        label: 'main',
        signal: lifetime.signal,
        owner: async () => owner,
        warn() {},
    });
    mockWindows('settings');
    const client = createDataManagementWindow({
        label: 'settings',
        signal: lifetime.signal,
        warn() {},
    });
    const analytics = createTestAnalyticsWindow('settings');
    const presentation = await createTestWindowPresentation('settings');
    presentation.install();
    await Promise.all([main.ready, client.ready]);
    const provide = {
        ...settings.viewOptions.global.provide,
        [dataManagementApiKey as symbol]: client.api,
        [storageApiKey as symbol]: createStorageWindow(client.api),
        [analyticsPreferencesApiKey as symbol]: analytics.preferences,
    };
    return {
        database: settings.database,
        api: client.api,
        install() {
            for (const key of Reflect.ownKeys(provide))
                Reflect.set(config.global.provide, key, Reflect.get(provide, key));
        },
        async dispose() {
            lifetime.abort();
            await owner.dispose();
            settings.dispose();
            presentation.window.dispose();
            for (const key of Reflect.ownKeys(provide))
                Reflect.deleteProperty(config.global.provide, key);
        },
    };
}
