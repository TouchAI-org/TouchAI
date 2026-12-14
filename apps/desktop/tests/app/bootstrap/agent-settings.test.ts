// Load after the fixture installs OS/network boundary mocks, before timed setup.
await import('@/app/composition/main');

import { mockWindows } from '@tauri-apps/api/mocks';
import {
    createAgentWindowFixture,
    network,
    response,
    toolResponse,
} from '@tests/utils/agentWindow';
import { emitTauriChannelMessage, getTauriInvokeCalls, mockTauriCommand } from '@tests/utils/tauri';
import { createPinia, disposePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from 'vue';

import { selectToolCalls } from '@/app/api/agent/history';
import { toolSettingsApiKey } from '@/app/api/settings/tools';
import { initializeAgentWindow } from '@/app/bootstrap/agent';

let fixture: ReturnType<typeof createAgentWindowFixture>;
beforeEach(async () => {
    fixture = createAgentWindowFixture();
    mockTauriCommand('is_autostart_enabled', false);
    await fixture.window.ready;
});
afterEach(async () => {
    await fixture.window.dispose();
});

describe('given preferences belong to production main and views are bounded clients', () => {
    it('user finishes the same task after the model receives a missing-shell error and chooses another interpreter', async () => {
        vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
        vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Windows');
        await fixture.window.capabilities.waitForAgent();
        await fixture.window.settings.initialize();
        await fixture.window.settings.mutate('default_permission_mode', 'full-access');
        fixture.database.exec(
            `UPDATE built_in_tools SET config_json = '{"defaultWorkingDirectory":"C:/fixture"}' WHERE tool_id = 'bash'`
        );
        mockTauriCommand('built_in_tools_available_shells', ['bash', 'powershell']);
        const commands: Array<{ shell: string; command: string }> = [];
        mockTauriCommand('built_in_tools_start_bash', (payload) => {
            const { request, events } = payload as {
                request: { executionId: string; shell: string; command: string };
                events: unknown;
            };
            commands.push({ shell: request.shell, command: request.command });
            emitTauriChannelMessage(
                events,
                request.shell === 'bash'
                    ? {
                          kind: 'failed',
                          executionId: request.executionId,
                          error: 'GIT_BASH_UNAVAILABLE',
                      }
                    : {
                          kind: 'completed',
                          executionId: request.executionId,
                          response: {
                              ...request,
                              exitCode: 0,
                              success: true,
                              durationMs: 1,
                              combinedOutput: 'recovered shell output',
                          },
                      }
            );
            return true;
        });
        network.replies.push(
            toolResponse([
                {
                    id: 'first-shell',
                    name: 'builtin__bash',
                    arguments: JSON.stringify({
                        command: 'printf ready',
                        shell: 'bash',
                        reason: 'Read the environment',
                    }),
                },
            ]),
            toolResponse([
                {
                    id: 'second-shell',
                    name: 'builtin__bash',
                    arguments: JSON.stringify({
                        command: 'Write-Output ready',
                        shell: 'powershell',
                        reason: 'Use the available interpreter',
                    }),
                },
            ]),
            response('completed after choosing PowerShell')
        );
        const task = await fixture.window.api.startTask({
            prompt: 'run the command with an available interpreter',
        });
        expect((await task.completion).response).toBe('completed after choosing PowerShell');
        const recoveryRequest = network.requests[1]!.messages as Array<{
            role: string;
            content?: unknown;
        }>;
        expect(
            JSON.stringify(recoveryRequest.filter((message) => message.role === 'tool'))
        ).toContain('Git Bash');
        expect(JSON.stringify(network.requests[2])).toContain('recovered shell output');
        expect(commands).toEqual([
            { shell: 'bash', command: 'printf ready' },
            { shell: 'powershell', command: 'Write-Output ready' },
        ]);
        expect(fixture.window.api.getTaskSnapshot(task.taskId)?.status).toBe('completed');
        expect(
            fixture.window.api.getTaskSnapshot(task.taskId)!.sessionHistory.flatMap(selectToolCalls)
        ).toEqual([
            expect.objectContaining({ isError: true }),
            expect.objectContaining({ isError: false }),
        ]);
    });

    it('user opens settings with an unknown saved shell and receives automatic selection', async () => {
        fixture.database
            .prepare('INSERT INTO settings (key, value) VALUES (?, ?)')
            .run('bash_shell', 'removed-interpreter');
        await fixture.window.settings.initialize();
        expect(fixture.window.toolSettings!.getBashShellPreference()).toBe('auto');
        expect(
            fixture.database.prepare("SELECT value FROM settings WHERE key = 'bash_shell'").get()
        ).toEqual({ value: 'removed-interpreter' });
    });

    it('user submits an invalid shell choice and keeps the previous preference before saving a valid choice', async () => {
        await fixture.window.settings.initialize();
        await fixture.window.toolSettings!.updateBashShellPreference('bash');
        expect(() =>
            fixture.window.toolSettings!.updateBashShellPreference('invalid' as 'bash')
        ).toThrowError(expect.objectContaining({ name: 'ZodError' }));
        expect(fixture.window.toolSettings!.getBashShellPreference()).toBe('bash');
        expect(
            fixture.database.prepare("SELECT value FROM settings WHERE key = 'bash_shell'").get()
        ).toEqual({ value: 'bash' });
        await fixture.window.toolSettings!.updateBashShellPreference('pwsh');
        expect(fixture.window.toolSettings!.getBashShellPreference()).toBe('pwsh');
    });

    it.each([
        ['Win32', 'pwsh', 'PowerShell 7'],
        ['MacIntel', 'zsh', 'Zsh'],
        ['Linux x86_64', 'sh', 'sh'],
    ] as const)(
        'user selects a shell on %s and the next agent request advertises the committed interpreter',
        async (platform, shell, name) => {
            vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
            vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(platform);
            await fixture.window.settings.initialize();
            mockWindows('settings');
            const client = initializeAgentWindow();
            try {
                await client.settings.initialize();
                await client.toolSettings!.updateBashShellPreference(shell);
                expect(
                    fixture.database
                        .prepare("SELECT value FROM settings WHERE key = 'bash_shell'")
                        .get()
                ).toEqual({ value: shell });
                mockTauriCommand('built_in_tools_available_shells', [shell]);
                network.replies.push(response('ready with the selected shell'));
                const task = await fixture.window.api.startTask({
                    prompt: 'use the selected shell',
                });
                expect((await task.completion).response).toBe('ready with the selected shell');
                const declared = (
                    network.requests[0]!.tools as {
                        function: { name: string; description: string };
                    }[]
                ).find((tool) => tool.function.name === 'builtin__bash');
                expect(declared?.function.description).toContain(
                    `Default shell for this turn: ${name}`
                );
            } finally {
                await client.dispose();
            }
        }
    );

    it('user changes a preference in settings and an approved Agent tool sees the same committed value', async () => {
        await fixture.window.settings.initialize();
        mockWindows('settings');
        const client = initializeAgentWindow();
        try {
            await client.settings.initialize();
            expect(
                (await client.settings.mutate('output_scroll_behavior', 'stay_position')).status
            ).toBe('committed');
            network.replies.push(
                response('', false, {
                    name: 'builtin__setting',
                    arguments: JSON.stringify({
                        action: 'get',
                        keys: ['output_scroll_behavior'],
                    }),
                }),
                response('same saved preference')
            );
            const task = await fixture.window.api.startTask({
                prompt: 'read the changed preference',
            });
            expect((await task.completion).response).toBe('same saved preference');
            expect(JSON.stringify(network.requests[1])).toContain('stay_position');
            expect(fixture.window.settings.getSnapshot().outputScrollBehavior).toBe(
                'stay_position'
            );
            expect(
                fixture.database
                    .prepare("SELECT value FROM settings WHERE key = 'output_scroll_behavior'")
                    .get()
            ).toEqual({ value: 'stay_position' });
        } finally {
            await client.dispose();
        }
    });

    it('user reads ordinary preferences without receiving saved tool credentials or executable configuration', async () => {
        fixture.database.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(
            'search_settings',
            JSON.stringify({
                providers: { brave: { enabled: true, apiKey: 'tool-credential-marker' } },
            })
        );
        await fixture.window.settings.initialize();
        mockWindows('tray-menu');
        const ordinary = initializeAgentWindow();
        try {
            await ordinary.settings.initialize();
            const snapshot = ordinary.settings.getSnapshot();
            expect(Object.keys(snapshot)).not.toEqual(
                expect.arrayContaining(['searchSettings', 'browserSettings'])
            );
            expect(JSON.stringify(snapshot)).not.toMatch(
                /tool-credential-marker|fixture-secret|apiKey|api_endpoint/
            );
            expect(ordinary.toolSettings).toBeUndefined();
            const payloads = getTauriInvokeCalls('plugin:event|emit_to').map(
                (call) => call.payload
            );
            expect(
                JSON.stringify(
                    payloads.filter((payload) => JSON.stringify(payload).includes('tray-menu'))
                )
            ).not.toContain('tool-credential-marker');
        } finally {
            await ordinary.dispose();
        }
    });

    it('user receives settings administration through main without copying its saved secrets to another window', async () => {
        fixture.database.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(
            'search_settings',
            JSON.stringify({
                providers: { brave: { enabled: true, apiKey: 'tools-only-secret' } },
            })
        );
        await fixture.window.settings.initialize();
        mockWindows('settings');
        const client = initializeAgentWindow();
        try {
            await client.settings.initialize();
            expect(client.toolSettings!.getSearchSettings().providers.brave.apiKey).toBe(
                'tools-only-secret'
            );
            expect(JSON.stringify(client.settings.getSnapshot())).not.toContain(
                'tools-only-secret'
            );
            const next = client.toolSettings!.getSearchSettings();
            next.maxResults = 4;
            await client.toolSettings!.updateSearchSettings(next);
            expect(
                JSON.parse(
                    String(
                        fixture.database
                            .prepare("SELECT value FROM settings WHERE key = 'search_settings'")
                            .get()?.value
                    )
                )
            ).toMatchObject({
                maxResults: 4,
                providers: { brave: { apiKey: 'tools-only-secret' } },
            });
            await expect(
                client.api.startTask({ prompt: 'no secondary writer or execution' })
            ).rejects.toMatchObject({ code: 'MAIN_EXECUTION_HOST_REQUIRED' });
        } finally {
            await client.dispose();
        }
    });

    it('user closes main and a client fails rather than writing locally or reviving its owner', async () => {
        vi.useFakeTimers();
        await fixture.window.settings.initialize();
        mockWindows('settings');
        const client = initializeAgentWindow();
        try {
            await client.settings.initialize();
            await fixture.window.dispose();
            await expect(
                client.settings.mutate('output_scroll_behavior', 'stay_position')
            ).rejects.toMatchObject({ code: 'settings-owner-unavailable' });
            expect(
                fixture.database
                    .prepare("SELECT value FROM settings WHERE key = 'output_scroll_behavior'")
                    .get()
            ).toEqual({ value: 'auto' });
        } finally {
            await client.dispose();
        }
    });

    it('user detaches a tool settings projection without closing the main writer or another client', async () => {
        await fixture.window.settings.initialize();
        mockWindows('settings');
        const client = initializeAgentWindow();
        const pinia = createPinia();
        const app = createApp({ render: () => null });
        app.use(pinia);
        app.provide(toolSettingsApiKey, client.toolSettings!);
        try {
            const { useToolSettingsStore } = await import('@/stores/toolSettings');
            const store = app.runWithContext(() => useToolSettingsStore(pinia));
            await store.initialize();
            const incoming = fixture.window.toolSettings!.getBrowserSettings();
            incoming.headless = false;
            await fixture.window.toolSettings!.updateBrowserSettings(incoming);
            await vi.waitFor(() => expect(store.browserSettings.headless).toBe(false));
            disposePinia(pinia);
            await client.toolSettings!.updateBrowserSettings({ ...incoming, headless: true });
            expect(fixture.window.toolSettings!.getBrowserSettings().headless).toBe(true);
            expect(
                fixture.database
                    .prepare("SELECT value FROM settings WHERE key = 'browser_settings'")
                    .get()
            ).toMatchObject({ value: expect.stringContaining('"headless":true') });
        } finally {
            disposePinia(pinia);
            await client.dispose();
        }
    });

    it('user disables a builtin in settings and the next production turn cannot declare or execute it', async () => {
        await fixture.window.capabilities.waitForAgent();
        mockWindows('settings');
        const client = initializeAgentWindow();
        try {
            const saved = (await client.tools.findAllBuiltInTools()).find(
                (tool) => tool.tool_id === 'web_search'
            )!;
            expect(saved.enabled).toBe(1);
            await client.tools.updateBuiltInTool(saved.id, { enabled: 0 });
            network.replies.push(
                response('', false, {
                    name: 'builtin__web_search',
                    arguments: '{"query":"disabled"}',
                }),
                response('search is disabled')
            );
            const task = await fixture.window.api.startTask({
                prompt: 'respect the saved tool selection',
            });
            expect((await task.completion).response).toBe('search is disabled');
            expect(
                (network.requests[0]!.tools as { function: { name: string } }[]).map(
                    (tool) => tool.function.name
                )
            ).not.toContain('builtin__web_search');
            expect(
                fixture.window.api
                    .getTaskSnapshot(task.taskId)!
                    .sessionHistory.flatMap(selectToolCalls)
            ).toContainEqual(
                expect.objectContaining({ namespacedName: 'builtin__web_search', isError: true })
            );
            expect(
                fixture.database
                    .prepare("SELECT enabled FROM built_in_tools WHERE tool_id = 'web_search'")
                    .get()
            ).toEqual({ enabled: 0 });
            mockWindows('tray-menu');
            const ordinary = initializeAgentWindow();
            try {
                await expect(ordinary.tools.findAllBuiltInTools()).rejects.toMatchObject({
                    code: 'TOOLS_COMMAND_UNAVAILABLE',
                });
            } finally {
                await ordinary.dispose();
            }
        } finally {
            await client.dispose();
        }
    });
});
