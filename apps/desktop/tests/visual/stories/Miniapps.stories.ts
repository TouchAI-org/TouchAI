import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { mockIPC } from '@tauri-apps/api/mocks';
import { provide } from 'vue';

import { miniappsApiKey } from '@/app/api/miniapps';
import { createMiniappParameterResolver } from '@/app/api/miniapps';
import { assembleMiniappsWindow } from '@/app/composition/miniapps';
import { setLocale } from '@/i18n';
import type {
    NativeMiniappEntryRequest,
    NativeMiniappInstalledApp,
    NativeMiniappRollbackRequest,
} from '@/platform/native/miniapps';
import MiniappsView from '@/views/SettingsView/components/Miniapps/index.vue';

const meta = {
    decorators: [
        () => ({
            setup() {
                provide(miniappsApiKey, assembleMiniappsWindow());
            },
            template: '<story />',
        }),
    ],
    title: 'Settings/Miniapps',
    component: MiniappsView,
} satisfies Meta<typeof MiniappsView>;
export default meta;
type Story = StoryObj<typeof meta>;

const candidate = {
    packagePath: 'loan-planner/revisions/first',
    digest: `sha256:${'a'.repeat(64)}`,
    totalBytes: 1250,
    files: ['index.html'],
    manifest: {
        manifestVersion: 1,
        id: 'local.loan-planner',
        name: 'Loan planner',
        version: '1.0.0',
        hostApi: '^1.0.0',
        runtime: { kind: 'html' },
        data: { schemaVersion: 1 },
        permissions: ['storage:instance'],
        contributes: {
            entries: [
                {
                    id: 'planner',
                    title: 'Loan planner',
                    defaultMode: 'standalone_tool',
                    parameters: {
                        schema: {
                            type: 'object',
                            properties: {
                                principal: { type: 'number', exclusiveMinimum: 0 },
                                termMonths: { type: 'integer', minimum: 1, maximum: 600 },
                                currency: { type: 'string', enum: ['CNY', 'USD'] },
                            },
                            additionalProperties: false,
                            required: ['principal', 'termMonths', 'currency'],
                        },
                        defaults: { termMonths: 12, currency: 'CNY' },
                    },
                    modes: {
                        desktop_widget: {
                            entry: 'index.html',
                            instancePolicy: 'reuse',
                            sizePresets: ['square-small'],
                        },
                        standalone_tool: { entry: 'index.html', instancePolicy: 'reuse' },
                        conversation_app: { entry: 'index.html', instancePolicy: 'per_invocation' },
                    },
                },
            ],
            search: [
                {
                    id: 'loan',
                    entryId: 'planner',
                    mode: 'standalone_tool',
                    keywords: ['mortgage'],
                    accepts: ['text'],
                },
            ],
        },
    },
};

function render(
    state: 'packages' | 'empty' | 'failure' | 'managed',
    language: 'en-US' | 'zh-CN' = 'en-US'
) {
    return () => ({
        components: { MiniappsView },
        setup() {
            setLocale(language);
            let scans = 0;
            let imported = false;
            const appId = 'c5801587-a99a-4ef4-a671-7d590b2dfc8b';
            function installation(
                digest: string,
                version: string,
                generation = 1
            ): NativeMiniappInstalledApp {
                return {
                    record: {
                        formatVersion: 1,
                        appId,
                        generation,
                        displayName: candidate.manifest.name,
                        enabled: false,
                        activeRevision: digest,
                        grants: { revision: digest, permissions: [] },
                    },
                    package: {
                        ...candidate,
                        packagePath: `${appId}/revisions/${digest.slice(7)}`,
                        digest,
                        manifest: { ...candidate.manifest, version },
                    },
                    revisions: [{ digest, version }],
                };
            }
            let installed: NativeMiniappInstalledApp[] =
                state === 'managed' ? [installation(`sha256:${'b'.repeat(64)}`, '0.9.0')] : [];
            mockIPC((command, payload) => {
                if (command === 'miniapp_import_package') {
                    imported = true;
                    return candidate;
                }
                if (command === 'miniapp_list_installed')
                    return { apps: installed, diagnostics: [], truncated: false };
                if (command === 'miniapp_install_package') {
                    const app = installation(candidate.digest, '1.0.0');
                    installed = [app];
                    return app;
                }
                if (command === 'miniapp_update_package') {
                    const previous = installed[0]!;
                    const app = installation(
                        candidate.digest,
                        '1.0.0',
                        previous.record.generation + 1
                    );
                    installed = [{ ...app, revisions: [...previous.revisions, ...app.revisions] }];
                    return installed[0];
                }
                if (command === 'miniapp_rollback_package') {
                    const { request } = payload as { request: NativeMiniappRollbackRequest };
                    const previous = installed[0]!;
                    const selected = previous.revisions.find(
                        (item) => item.digest === request.revision
                    )!;
                    installed = [
                        {
                            ...installation(
                                selected.digest,
                                selected.version,
                                previous.record.generation + 1
                            ),
                            revisions: previous.revisions,
                        },
                    ];
                    return installed[0];
                }
                if (command === 'miniapp_prepare_entry') {
                    const { request } = payload as { request: NativeMiniappEntryRequest };
                    return {
                        digest: request.digest,
                        entry: 'index.html',
                        html: '<main>Loan planner</main>',
                        parameters: createMiniappParameterResolver(
                            candidate.manifest.contributes.entries[0]!.parameters
                        )(request.arguments, request.fixedBindings),
                        fixedKeys: Object.keys(request.fixedBindings as object).sort(),
                    };
                }
                if (command !== 'miniapp_inspect_packages') return;
                scans += 1;
                if (state === 'failure' && scans === 2) throw new Error('MINIAPP_IO');
                return {
                    packages:
                        (state === 'empty' && !imported) || (state === 'failure' && scans > 2)
                            ? []
                            : [candidate],
                    diagnostics:
                        state === 'packages'
                            ? [{ packagePath: 'broken/revisions/first', code: 'UNSAFE_PACKAGE' }]
                            : [],
                    truncated: state === 'packages',
                };
            });
        },
        template: '<main class="min-h-screen bg-canvas"><MiniappsView /></main>',
    });
}

export const Packages: Story = { render: render('packages') };
export const Chinese: Story = { render: render('packages', 'zh-CN') };
export const Empty: Story = { render: render('empty') };
export const RefreshRecovery: Story = { render: render('failure') };
export const Managed: Story = { render: render('managed') };
export const ManagedChinese: Story = { render: render('managed', 'zh-CN') };
