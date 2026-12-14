import { createBashToolsFixture } from '@tests/utils/bashTools';
import { emitTauriChannelMessage, getTauriInvokeCalls, mockTauriCommand } from '@tests/utils/tauri';
import { toolMessages } from '@tests/utils/toolMessages';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createBashTools } from '@/modules/tools';
import { DEFAULT_BASH_TOOL_CONFIG } from '@/modules/tools/builtin/bash/constants';

const config = {
    ...DEFAULT_BASH_TOOL_CONFIG,
    defaultWorkingDirectory: 'C:/project',
    allowedWorkingDirectories: ['C:/project'],
};

beforeEach(() => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Windows');
    mockTauriCommand('built_in_tools_available_shells', ['bash', 'pwsh', 'powershell']);
});

describe('given the preferred installed interpreter is resolved before command generation', () => {
    it.each([
        ['Win32', ['powershell']],
        ['MacIntel', ['zsh', 'sh']],
        ['Linux x86_64', ['bash', 'sh']],
    ])('user only receives installed shell choices on %s', async (platform, available) => {
        vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform as string);
        vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(platform as string);
        mockTauriCommand('built_in_tools_available_shells', available);
        const { tool } = createBashToolsFixture();
        const definition = await tool.buildToolDefinition('builtin__bash', config);
        expect(definition.input_schema.properties.shell).toMatchObject({ enum: available });
    });

    it('user can prepare a task without an installed shell and receives a normal tool error', async () => {
        mockTauriCommand('built_in_tools_available_shells', []);
        mockTauriCommand('built_in_tools_execute_bash', () => {
            throw new Error('SCRIPT_SHELL_UNAVAILABLE');
        });
        const { tool } = createBashToolsFixture();
        const definition = await tool.buildToolDefinition('builtin__bash', config);
        expect(definition.input_schema.properties).not.toHaveProperty('shell');
        await expect(
            tool.execute({ command: 'echo ready' }, config, { callId: 'missing', iteration: 0 })
        ).resolves.toMatchObject({ isError: true, status: 'error', sideEffect: 'none' });
    });

    it('user sees an unavailable saved default excluded from the choices without losing the task', async () => {
        mockTauriCommand('built_in_tools_available_shells', ['bash']);
        const tool = createBashTools({
            messages: toolMessages,
            getShellPreference: () => 'pwsh',
        })[0]!;
        const definition = await tool.buildToolDefinition('builtin__bash', config);
        expect(definition.input_schema.properties.shell).toMatchObject({ enum: ['bash'] });
        expect(definition.description).toContain('PowerShell 7 is unavailable');
    });

    it.each([
        ['bash', 'Git Bash', "printf '%s' ready"],
        ['pwsh', 'PowerShell 7', "Write-Output 'ready'"],
        ['powershell', 'Windows PowerShell 5.1', "Write-Output 'ready'"],
    ])(
        'user gets matching instructions and execution when the default is %s',
        async (shell, name, command) => {
            mockTauriCommand('built_in_tools_available_shells', [shell]);
            const { tool } = createBashToolsFixture();
            const prepared = await tool.prepareForTurn(config);
            const declaration = await prepared.buildToolDefinition('builtin__bash', config);
            expect(declaration.description).toContain(`Default shell for this turn: ${name}`);
            mockTauriCommand('built_in_tools_execute_bash', (payload) => {
                const { request } = payload as { request: { shell: string; command: string } };
                expect(request.shell).toBe(shell);
                expect(request.command).toBe(command);
                return {
                    ...request,
                    exitCode: 0,
                    success: true,
                    durationMs: 1,
                    stdout: 'ready',
                    stderr: '',
                    combinedOutput: 'ready',
                };
            });
            const approval = await prepared.buildApprovalRequest(
                { command },
                config,
                'builtin__bash',
                { callId: 'test', iteration: 0 }
            );
            expect(approval).not.toBeNull();
            expect(approval?.command).toContain(command);
            if (shell === 'bash') expect(approval?.command).toContain('Git Bash');
            const result = await prepared.execute({ command }, config, {
                callId: 'test',
                iteration: 0,
            });
            expect(result.result).toContain(`Shell: ${shell}`);
            expect(result.status).toBe('success');
        }
    );

    it('user retains the advertised shell when installations change during a turn', async () => {
        mockTauriCommand('built_in_tools_available_shells', ['bash']);
        const { tool } = createBashToolsFixture();
        const prepared = await tool.prepareForTurn(config);
        await prepared.buildToolDefinition('builtin__bash', config);
        mockTauriCommand('built_in_tools_available_shells', ['pwsh']);
        mockTauriCommand('built_in_tools_execute_bash', (payload) => {
            expect(payload).toMatchObject({ request: { shell: 'bash' } });
            throw new Error('GIT_BASH_UNAVAILABLE');
        });
        await expect(
            prepared.execute({ command: 'printf ready' }, config, { callId: 'test', iteration: 0 })
        ).resolves.toMatchObject({
            isError: true,
            status: 'error',
            sideEffect: 'none',
            result: expect.stringContaining('Git Bash'),
        });
        expect(getTauriInvokeCalls('built_in_tools_execute_bash')[0]?.payload).toMatchObject({
            request: { shell: 'bash' },
        });
        expect(getTauriInvokeCalls('built_in_tools_execute_bash')).toHaveLength(1);
        const next = await tool.prepareForTurn(config);
        expect((await next.buildToolDefinition('builtin__bash', config)).description).toContain(
            'Default shell for this turn: PowerShell 7'
        );
    });

    it.each(['pwsh', 'powershell'])(
        'user can explicitly select %s when Bash is preferred',
        async (shell) => {
            mockTauriCommand('built_in_tools_available_shells', ['bash']);
            const { tool } = createBashToolsFixture();
            const prepared = await tool.prepareForTurn(config);
            await prepared.buildToolDefinition('builtin__bash', config);
            mockTauriCommand('built_in_tools_execute_bash', (payload) => {
                expect(payload).toMatchObject({ request: { shell } });
                return {
                    shell,
                    exitCode: 7,
                    success: false,
                    durationMs: 1,
                    combinedOutput: 'failed',
                    stdout: '',
                    stderr: 'failed',
                };
            });
            expect(
                await prepared.execute({ command: 'exit 7', shell }, config, {
                    callId: 'test',
                    iteration: 0,
                })
            ).toMatchObject({ status: 'error' });
            expect(getTauriInvokeCalls('built_in_tools_execute_bash')).toHaveLength(1);
        }
    );

    it('user sees the selected interpreter in live output before the command finishes', async () => {
        mockTauriCommand('built_in_tools_available_shells', ['pwsh']);
        const { tool } = createBashToolsFixture();
        const prepared = await tool.prepareForTurn(config);
        await prepared.buildToolDefinition('builtin__bash', config);
        const deltas: string[] = [];
        mockTauriCommand('built_in_tools_start_bash', (payload) => {
            const { request, events } = payload as {
                request: { executionId: string; shell: string };
                events: unknown;
            };
            emitTauriChannelMessage(events, {
                kind: 'chunk',
                executionId: request.executionId,
                stream: 'stdout',
                chunk: 'ready',
            });
            expect(deltas[0]).toContain('Shell: pwsh');
            emitTauriChannelMessage(
                events,
                {
                    kind: 'completed',
                    executionId: request.executionId,
                    response: {
                        shell: request.shell,
                        exitCode: 0,
                        success: true,
                        durationMs: 1,
                        combinedOutput: 'ready',
                    },
                },
                1
            );
            return true;
        });
        const result = await prepared.execute({ command: 'Write-Output ready' }, config, {
            callId: 'stream',
            iteration: 0,
            emitToolEvent: (event) => {
                if (event.type === 'result_delta') deltas.push(event.result ?? '');
            },
        });
        expect(result.result).toContain('Shell: pwsh');
    });
});

describe('given the user has selected a default shell in settings', () => {
    it.each([
        ['bash', 'Git Bash', 'printf ready'],
        ['pwsh', 'PowerShell 7', 'Write-Output ready'],
        ['powershell', 'Windows PowerShell 5.1', 'Write-Output ready'],
    ] as const)(
        'user selects %s and receives matching instructions, approval and execution',
        async (shell, name, command) => {
            mockTauriCommand('built_in_tools_available_shells', ['bash', 'pwsh', 'powershell']);
            const tool = createBashTools({
                messages: toolMessages,
                getShellPreference: () => shell,
            })[0]!;
            const prepared = await tool.prepareForTurn(config);
            const declaration = await prepared.buildToolDefinition('builtin__bash', config);
            expect(declaration.description).toContain(`Default shell for this turn: ${name}`);
            const approval = await prepared.buildApprovalRequest(
                { command },
                config,
                'builtin__bash',
                { callId: 'selected', iteration: 0 }
            );
            expect(approval).not.toBeNull();
            expect(approval?.command).toContain(command);
            if (shell === 'bash') expect(approval?.command).toContain('Git Bash');
            mockTauriCommand('built_in_tools_execute_bash', (payload) => {
                expect(payload).toMatchObject({ request: { command, shell } });
                return {
                    shell,
                    exitCode: 0,
                    success: true,
                    durationMs: 1,
                    combinedOutput: 'ready',
                };
            });
            expect(
                await prepared.execute({ command }, config, { callId: 'selected', iteration: 0 })
            ).toMatchObject({
                status: 'success',
                result: expect.stringContaining(`Shell: ${shell}`),
            });
        }
    );

    it('user changes the preference during a turn and only the next turn changes interpreter', async () => {
        let preference: 'bash' | 'pwsh' | 'auto' = 'bash';
        const tool = createBashTools({
            messages: toolMessages,
            getShellPreference: () => preference,
        })[0]!;
        const prepared = await tool.prepareForTurn(config);
        await prepared.buildToolDefinition('builtin__bash', config);
        preference = 'pwsh';
        mockTauriCommand('built_in_tools_execute_bash', (payload) => {
            expect(payload).toMatchObject({ request: { shell: 'bash' } });
            return {
                shell: 'bash',
                exitCode: 0,
                success: true,
                durationMs: 1,
                combinedOutput: 'ready',
            };
        });
        expect(
            await prepared.execute({ command: 'printf ready' }, config, {
                callId: 'frozen',
                iteration: 0,
            })
        ).toMatchObject({ status: 'success' });
        const next = await tool.prepareForTurn(config);
        expect((await next.buildToolDefinition('builtin__bash', config)).description).toContain(
            'Default shell for this turn: PowerShell 7'
        );
        preference = 'auto';
        mockTauriCommand('built_in_tools_available_shells', ['powershell']);
        const automatic = await tool.prepareForTurn(config);
        expect(
            (await automatic.buildToolDefinition('builtin__bash', config)).description
        ).toContain('Default shell for this turn: Windows PowerShell 5.1');
    });

    it('user gets a missing-interpreter error without replay when the selected shell is unavailable', async () => {
        const tool = createBashTools({
            messages: toolMessages,
            getShellPreference: () => 'pwsh',
        })[0]!;
        const prepared = await tool.prepareForTurn(config);
        await prepared.buildToolDefinition('builtin__bash', config);
        mockTauriCommand('built_in_tools_execute_bash', () => {
            throw new Error('POWERSHELL_7_UNAVAILABLE');
        });
        await expect(
            prepared.execute({ command: 'Write-Output ready' }, config, {
                callId: 'missing',
                iteration: 0,
            })
        ).resolves.toMatchObject({
            isError: true,
            status: 'error',
            sideEffect: 'none',
            result: expect.stringContaining('PowerShell 7'),
        });
        expect(getTauriInvokeCalls('built_in_tools_execute_bash')).toHaveLength(1);
    });
});

describe.each([
    ['MacIntel', 'macOS', 'zsh', 'Zsh'],
    ['Linux x86_64', 'Linux', 'bash', 'Bash'],
] as const)('given a %s desktop', (platform, name, shell, shellName) => {
    function usePlatform() {
        vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
        vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(platform);
    }
    const unixConfig = {
        ...config,
        defaultWorkingDirectory: '/home/user/project',
        allowedWorkingDirectories: ['/home/user/project'],
    };

    it('user runs the automatic shell with matching platform instructions and approval', async () => {
        usePlatform();
        mockTauriCommand('built_in_tools_available_shells', [shell]);
        const { tool } = createBashToolsFixture();
        const prepared = await tool.prepareForTurn(unixConfig);
        const definition = await prepared.buildToolDefinition('builtin__bash', unixConfig);
        expect(definition.description).toContain(`Platform: ${name}.`);
        expect(definition.description).toContain(`Default shell for this turn: ${shellName}`);
        expect(definition.description).not.toContain('Git Bash');
        expect(definition.input_schema.properties?.shell).toMatchObject({
            enum: [shell],
        });
        const approval = await prepared.buildApprovalRequest(
            { command: 'printf ready' },
            unixConfig,
            'builtin__bash',
            { callId: 'unix', iteration: 0 }
        );
        expect(approval?.command).toContain(`${shellName}\n`);
        mockTauriCommand('built_in_tools_execute_bash', (payload) => {
            expect(payload).toMatchObject({
                request: {
                    shell,
                    command: 'printf ready',
                    allowedWorkingDirectories: ['/home/user/project'],
                },
            });
            return { shell, success: true, exitCode: 0, durationMs: 1, combinedOutput: 'ready' };
        });
        expect(
            await prepared.execute({ command: 'printf ready' }, unixConfig, {
                callId: 'unix',
                iteration: 0,
            })
        ).toMatchObject({ status: 'success', result: expect.stringContaining(`Shell: ${shell}`) });
        expect(
            await prepared.buildApprovalRequest(
                { command: 'printf ready' },
                {
                    ...unixConfig,
                },
                'builtin__bash',
                { callId: 'full-access', iteration: 0, permissionMode: 'full-access' }
            )
        ).toBeNull();
    });

    it.each(['bash', 'zsh', 'sh', 'pwsh'] as const)(
        'user saves %s and receives matching execution from the available interpreters',
        async (selected) => {
            usePlatform();
            mockTauriCommand('built_in_tools_available_shells', ['bash', 'zsh', 'sh', 'pwsh']);
            const tool = createBashTools({
                messages: toolMessages,
                getShellPreference: () => selected,
            })[0]!;
            const prepared = await tool.prepareForTurn(unixConfig);
            expect(
                (await prepared.buildToolDefinition('builtin__bash', unixConfig)).description
            ).toContain(`shell: "${selected}"`);
            mockTauriCommand('built_in_tools_execute_bash', (payload) => {
                expect(payload).toMatchObject({
                    request: { shell: selected, allowedWorkingDirectories: ['/home/user/project'] },
                });
                return {
                    shell: selected,
                    success: true,
                    exitCode: 0,
                    durationMs: 1,
                    combinedOutput: 'ready',
                };
            });
            expect(
                await prepared.execute({ command: 'echo ready' }, unixConfig, {
                    callId: 'selected',
                    iteration: 0,
                })
            ).toMatchObject({ status: 'success' });
        }
    );

    it('user imports a Windows-only preference and gets the platform default before generation', async () => {
        usePlatform();
        mockTauriCommand('built_in_tools_available_shells', [shell]);
        const tool = createBashTools({
            messages: toolMessages,
            getShellPreference: () => 'powershell',
        })[0]!;
        const prepared = await tool.prepareForTurn(unixConfig);
        expect(
            (await prepared.buildToolDefinition('builtin__bash', unixConfig)).description
        ).toContain(`Default shell for this turn: ${shellName}`);
    });

    it('user selects an absent Unix shell and receives a localized error without another execution', async () => {
        usePlatform();
        const tool = createBashTools({
            messages: toolMessages,
            getShellPreference: () => 'zsh',
        })[0]!;
        mockTauriCommand('built_in_tools_execute_bash', () => {
            throw new Error('ZSH_UNAVAILABLE');
        });
        await expect(
            tool.execute({ command: 'echo ready' }, unixConfig, { callId: 'missing', iteration: 0 })
        ).resolves.toMatchObject({
            isError: true,
            status: 'error',
            sideEffect: 'none',
            result: expect.stringContaining('Zsh'),
        });
        expect(getTauriInvokeCalls('built_in_tools_execute_bash')).toHaveLength(1);
    });
});
