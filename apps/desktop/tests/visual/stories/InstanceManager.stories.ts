import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { mockIPC } from '@tauri-apps/api/mocks';
import { provide } from 'vue';

import { miniappsApiKey } from '@/app/api/miniapps';
import { type MiniappInstance } from '@/app/api/miniapps';
import { type MiniappInstalledApp } from '@/app/api/miniapps';
import { parseMiniappManifest } from '@/app/api/miniapps';
import { assembleMiniappsWindow } from '@/app/composition/miniapps';
import { setLocale } from '@/i18n';
import InstanceManager from '@/views/SettingsView/components/Miniapps/InstanceManager.vue';

const meta = {
    decorators: [
        () => ({
            setup() {
                provide(miniappsApiKey, assembleMiniappsWindow());
            },
            template: '<story />',
        }),
    ],
    title: 'Settings/Miniapp instances',
    component: InstanceManager,
} satisfies Meta<typeof InstanceManager>;
export default meta;
type Story = StoryObj<typeof meta>;

const appId = 'd68773e1-1f59-40aa-8e21-495a840a952f';
const revision = `sha256:${'a'.repeat(64)}`;
const app: MiniappInstalledApp = {
    record: {
        formatVersion: 1,
        appId,
        generation: 2,
        displayName: 'Stock monitor',
        enabled: true,
        archived: false,
        retainedGrants: [],
        activeRevision: revision,
        grants: { revision, permissions: ['network:request', 'monitors:run'] },
    },
    package: {
        packagePath: `${appId}/revisions/${revision.slice(7)}`,
        digest: revision,
        files: ['index.html'],
        totalBytes: 1024,
        manifest: parseMiniappManifest(
            {
                manifestVersion: 1,
                id: 'local.stock-monitor',
                name: 'Stock monitor',
                version: '1.0.0',
                hostApi: '^1.0.0',
                runtime: { kind: 'html' },
                data: { schemaVersion: 1 },
                permissions: ['network:request', 'monitors:run'],
                network: { origins: ['https://api.example.com'] },
                contributes: {
                    entries: [
                        {
                            id: 'stock',
                            title: 'Stock monitor',
                            defaultMode: 'desktop_widget',
                            modes: {
                                desktop_widget: {
                                    entry: 'index.html',
                                    instancePolicy: 'reuse',
                                    sizePresets: ['square-small', 'square-medium'],
                                },
                            },
                            parameters: {
                                schema: {
                                    type: 'object',
                                    properties: { endpoint: { type: 'string' } },
                                    required: ['endpoint'],
                                    additionalProperties: false,
                                },
                            },
                            monitor: { urlParameter: 'endpoint', intervalSeconds: 60 },
                        },
                    ],
                },
            },
            ['index.html']
        ),
    },
    revisions: [{ digest: revision, version: '1.0.0' }],
};

function render(width: number, language: 'en-US' | 'zh-CN', monitored: boolean) {
    return () => ({
        components: { InstanceManager },
        setup() {
            setLocale(language);
            let item: MiniappInstance = {
                instance: {
                    formatVersion: 1,
                    generation: 1,
                    instanceId: '847fd170-37b8-4a7d-a27a-81cd023035ce',
                    appId,
                    revisionId: revision,
                    entryId: 'stock',
                    mode: 'desktop_widget',
                    parameters: { endpoint: 'https://api.example.com/quote?symbol=EXAMPLE' },
                    fixedBindings: {},
                    conversationId: null,
                    invocationId: null,
                    schemaVersion: 1,
                    restore: false,
                },
                preferences: {
                    formatVersion: 1,
                    generation: 0,
                    paused: false,
                    pinned: false,
                    restore: false,
                    placement: null,
                },
                running: false,
                widgetSizes: [],
                ...(monitored
                    ? {
                          monitor: {
                              intervalSeconds: 60,
                              running: true,
                              record: {
                                  formatVersion: 1 as const,
                                  generation: 3,
                                  enabled: true,
                                  lastSuccess: {
                                      data: { price: 43 },
                                      fetchedAt: 1794272400000,
                                      sourceDate: null,
                                  },
                                  lastAttempt: 1794272460000,
                                  lastError: 'NETWORK_TIMEOUT',
                                  failures: 1,
                                  alertActive: false,
                              },
                          },
                      }
                    : {}),
            };
            mockIPC((command, payload) => {
                if (command === 'miniapp_list_instances')
                    return { instances: [item], diagnostics: [], truncated: false };
                if (command === 'miniapp_set_monitor') {
                    const { enabled, expectedGeneration } = payload as {
                        enabled: boolean;
                        expectedGeneration: number;
                    };
                    if (!item.monitor || expectedGeneration !== item.monitor.record.generation)
                        throw Error('GENERATION_CONFLICT');
                    item = {
                        ...item,
                        monitor: {
                            ...item.monitor,
                            running: enabled,
                            record: {
                                ...item.monitor.record,
                                generation: expectedGeneration + 1,
                                enabled,
                            },
                        },
                    };
                    return { record: item.monitor!.record, running: item.monitor!.running };
                }
                if (command === 'plugin:event|listen') return 1;
                if (command === 'plugin:event|unlisten') return;
                if (command === 'miniapp_update_instance') {
                    const { request } = payload as {
                        request: {
                            paused: boolean;
                            pinned: boolean;
                            restore: boolean;
                            placement: null;
                        };
                    };
                    const preferences = {
                        ...item.preferences,
                        ...request,
                        generation: item.preferences.generation + 1,
                    };
                    item = { ...item, preferences };
                    return preferences;
                }
            });
            return { app, width };
        },
        template:
            '<main :style="{width: width + \'px\', maxWidth: \'100%\'}" class="min-h-screen bg-canvas p-6"><InstanceManager :app="app" /></main>',
    });
}

export const BeforeNarrow: Story = { args: { app }, render: render(656, 'zh-CN', false) };
export const MonitorNarrow: Story = { args: { app }, render: render(656, 'zh-CN', true) };
export const BeforeDefault: Story = { args: { app }, render: render(856, 'en-US', false) };
export const MonitorDefault: Story = { args: { app }, render: render(856, 'en-US', true) };
