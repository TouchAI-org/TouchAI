import { createBashToolsFixture } from '@tests/utils/bashTools';
import { getLastTauriInvokeCall, getTauriInvokeCalls, mockTauriCommand } from '@tests/utils/tauri';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { BaseBuiltInToolExecutionContext } from '@/modules/tools';
import {
    BASH_TOOL_TIMEOUT_MAX_MS,
    DEFAULT_BASH_TOOL_CONFIG,
} from '@/modules/tools/builtin/bash/constants';
import type { BuiltInBashExecutionResponse } from '@/platform/native';

let bashTool: ReturnType<typeof createBashToolsFixture>['tool'];
let executeBashTool: ReturnType<typeof createBashToolsFixture>['execute'];
let createBashApprovalRequest: ReturnType<typeof createBashToolsFixture>['approval'];
let parseBashToolConfig: ReturnType<
    typeof createBashToolsFixture
>['operations']['parseBashToolConfig'];

beforeEach(() => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Windows');
    ({
        tool: bashTool,
        execute: executeBashTool,
        approval: createBashApprovalRequest,
        operations: { parseBashToolConfig },
    } = createBashToolsFixture());
});

vi.mock('@tauri-apps/api/path', () => ({
    desktopDir: vi.fn().mockResolvedValue('C:\\Users\\test\\Desktop'),
}));

const MOCK_RESPONSE: BuiltInBashExecutionResponse = {
    command: 'dir',
    shell: 'powershell',
    workingDirectory: 'D:/project',
    exitCode: 0,
    success: true,
    timedOut: false,
    cancelled: false,
    durationMs: 10,
    stdout: 'ok',
    stderr: '',
    combinedOutput: 'ok',
};

function mockBashExecute() {
    mockTauriCommand('built_in_tools_execute_bash', MOCK_RESPONSE);
}

function fakeContext(
    overrides: Partial<BaseBuiltInToolExecutionContext> = {}
): BaseBuiltInToolExecutionContext {
    return {
        callId: 'call-1',
        signal: undefined,
        iteration: 0,

        ...overrides,
    };
}

describe('user runs a shell command from the assistant', () => {
    beforeEach(() => {
        mockBashExecute();
    });

    it('user approves the selected interpreter and receives the Git Bash result', async () => {
        const args = { command: `printf '%s\\n' 'shell marker'`, shell: 'bash' };
        const config = {
            ...DEFAULT_BASH_TOOL_CONFIG,
            defaultWorkingDirectory: 'D:/project',
            allowedWorkingDirectories: ['D:/project'],
        };

        await expect(createBashApprovalRequest(args, config)).resolves.toMatchObject({
            command: `Git Bash\n${args.command}\nD:/project`,
        });
        await expect(
            createBashApprovalRequest(args, { ...config, approvalMode: 'never' })
        ).resolves.toBeNull();
        mockTauriCommand('built_in_tools_execute_bash', (payload: unknown) => {
            const { request } = payload as { request: Record<string, unknown> };
            expect(request).toMatchObject({
                shell: 'bash',
                command: args.command,
                workingDirectory: 'D:/project',
                allowedWorkingDirectories: ['D:/project'],
            });
            return { ...MOCK_RESPONSE, shell: 'bash', combinedOutput: 'shell marker' };
        });

        const result = await executeBashTool(args, config, fakeContext({ approvalGranted: true }));

        expect(result.result).toContain('Shell: bash');
        expect(result.result).toContain('shell marker');
    });

    it('user keeps PowerShell approval rules when they explicitly select PowerShell', async () => {
        const args = { command: 'Write-Output alpha', shell: 'powershell' };
        const config = { ...DEFAULT_BASH_TOOL_CONFIG, defaultWorkingDirectory: 'D:/project' };
        await expect(createBashApprovalRequest(args, config)).resolves.toBeNull();
        await executeBashTool(args, config, fakeContext());

        expect(getLastTauriInvokeCall('built_in_tools_execute_bash')?.payload).toMatchObject({
            request: { shell: 'powershell', command: args.command },
        });
    });

    it('user gets an error before execution if a search specifies a script shell', async () => {
        await expect(
            executeBashTool(
                { search: { pattern: 'text' }, shell: 'bash' },
                DEFAULT_BASH_TOOL_CONFIG,
                fakeContext()
            )
        ).rejects.toThrow();
        expect(getTauriInvokeCalls('built_in_tools_execute_bash')).toHaveLength(0);
    });

    it('user approves a structured text search and receives the native search output', async () => {
        const config = {
            ...DEFAULT_BASH_TOOL_CONFIG,
            approvalMode: 'always' as const,
            defaultWorkingDirectory: 'D:/project',
            allowedWorkingDirectories: ['D:/project'],
        };
        const search = { pattern: '-flag; 中字', glob: '*.txt', literal: true };
        const args = { search, reason: 'Find configuration text' };
        const approval = await createBashApprovalRequest(args, config);
        expect(approval).toMatchObject({
            description: args.reason,
            command: expect.stringContaining(search.pattern),
        });
        expect(approval?.command).toContain('D:/project');
        expect(getTauriInvokeCalls('built_in_tools_execute_bash')).toHaveLength(0);
        mockTauriCommand('built_in_tools_execute_bash', {
            ...MOCK_RESPONSE,
            shell: 'rg',
            combinedOutput: 'notes.txt:3:-flag; 中字',
        });

        const result = await executeBashTool(args, config, fakeContext({ approvalGranted: true }));

        expect(result).toMatchObject({
            isError: false,
            result: expect.stringContaining('notes.txt:3:'),
        });
        expect(getLastTauriInvokeCall('built_in_tools_execute_bash')?.payload).toMatchObject({
            request: {
                search: { ...search, allowedWorkingDirectories: ['D:/project'] },
                workingDirectory: 'D:/project',
            },
        });
    });

    it('user gets a search rejected outside the configured directories before any native execution', async () => {
        const config = { ...DEFAULT_BASH_TOOL_CONFIG, allowedWorkingDirectories: ['D:/project'] };
        const args = { search: { pattern: 'text' }, workingDirectory: 'D:/other' };
        await expect(executeBashTool(args, config, fakeContext())).rejects.toThrow(/D:\/other/);
        expect(getTauriInvokeCalls('built_in_tools_execute_bash')).toHaveLength(0);
    });

    it('user does not run an ambiguous request containing a script and a native search', async () => {
        await expect(
            executeBashTool(
                { command: 'Write-Output hello', search: { pattern: 'text' } },
                DEFAULT_BASH_TOOL_CONFIG,
                fakeContext()
            )
        ).rejects.toThrow();
        expect(getTauriInvokeCalls('built_in_tools_execute_bash')).toHaveLength(0);
    });

    it('user sees raw output on when requested', async () => {
        const config = { ...DEFAULT_BASH_TOOL_CONFIG, defaultWorkingDirectory: 'D:/project' };
        await executeBashTool({ command: 'git status', rawOutput: true }, config, fakeContext());

        const call = getLastTauriInvokeCall('built_in_tools_execute_bash');
        expect(call?.payload).toEqual({
            request: expect.objectContaining({ rawOutput: true }),
        });
    });

    it('user sees raw output off when requested', async () => {
        const config = { ...DEFAULT_BASH_TOOL_CONFIG, defaultWorkingDirectory: 'D:/project' };
        await executeBashTool({ command: 'git status', rawOutput: false }, config, fakeContext());

        const call = getLastTauriInvokeCall('built_in_tools_execute_bash');
        expect(call?.payload).toEqual({
            request: expect.objectContaining({ rawOutput: false }),
        });
    });

    it('user sees raw output off by default', async () => {
        const config = { ...DEFAULT_BASH_TOOL_CONFIG, defaultWorkingDirectory: 'D:/project' };
        await executeBashTool({ command: 'dir' }, config, fakeContext());

        const call = getLastTauriInvokeCall('built_in_tools_execute_bash');
        expect(call?.payload).toEqual({
            request: expect.objectContaining({ rawOutput: false }),
        });
    });

    it('user runs a command with compression when no preference is saved', async () => {
        const config = {
            ...parseBashToolConfig(null),
            defaultWorkingDirectory: 'D:/project',
        };
        await executeBashTool({ command: 'dir' }, config, fakeContext());

        const call = getLastTauriInvokeCall('built_in_tools_execute_bash');
        expect(call?.payload).toEqual({
            request: expect.objectContaining({ compactOutput: true }),
        });
    });

    it('user sees output compaction off when the config disables it', async () => {
        const config = {
            ...parseBashToolConfig('{"compactOutput":false}'),
            defaultWorkingDirectory: 'D:/project',
        };
        await executeBashTool({ command: 'dir' }, config, fakeContext());

        const call = getLastTauriInvokeCall('built_in_tools_execute_bash');
        expect(call?.payload).toEqual({
            request: expect.objectContaining({ compactOutput: false }),
        });
    });

    it('user sees the execution id passed to the shell', async () => {
        const config = { ...DEFAULT_BASH_TOOL_CONFIG, defaultWorkingDirectory: 'D:/project' };
        await executeBashTool({ command: 'dir' }, config, fakeContext());

        const call = getLastTauriInvokeCall('built_in_tools_execute_bash');
        expect(call?.payload).toEqual({
            request: expect.objectContaining({ executionId: expect.any(String) }),
        });
    });

    it('user gets separate native executions when sessions reuse the same tool call id', async () => {
        const config = { ...DEFAULT_BASH_TOOL_CONFIG, defaultWorkingDirectory: 'D:/project' };

        await executeBashTool({ command: 'dir' }, config, fakeContext({ callId: 'same-call' }));
        await executeBashTool({ command: 'dir' }, config, fakeContext({ callId: 'same-call' }));

        const ids = getTauriInvokeCalls('built_in_tools_execute_bash').map(
            (call) => (call.payload as { request: { executionId: string } }).request.executionId
        );
        expect(ids).toHaveLength(2);
        expect(ids[0]).not.toBe(ids[1]);
    });

    it('user sees the configured timeout passed to the shell', async () => {
        const config = {
            ...DEFAULT_BASH_TOOL_CONFIG,
            defaultWorkingDirectory: 'D:/project',
            timeoutMs: 30000,
        };
        await executeBashTool({ command: 'dir' }, config, fakeContext());

        const call = getLastTauriInvokeCall('built_in_tools_execute_bash');
        expect(call?.payload).toEqual({
            request: expect.objectContaining({ timeoutMs: 30000 }),
        });
    });

    it('user sees the model shorten the timeout within the ceiling', async () => {
        const config = {
            ...DEFAULT_BASH_TOOL_CONFIG,
            defaultWorkingDirectory: 'D:/project',
            timeoutMs: 30000,
        };
        await executeBashTool(
            { command: 'dir' },
            config,
            fakeContext({ requestedTimeoutMs: 5000 })
        );

        const call = getLastTauriInvokeCall('built_in_tools_execute_bash');
        expect(call?.payload).toEqual({
            request: expect.objectContaining({ timeoutMs: 5000 }),
        });
    });

    it('user sees a model request capped at the configured ceiling', async () => {
        const config = {
            ...DEFAULT_BASH_TOOL_CONFIG,
            defaultWorkingDirectory: 'D:/project',
            timeoutMs: 15000,
        };
        await executeBashTool(
            { command: 'dir' },
            config,
            fakeContext({ requestedTimeoutMs: 600000 })
        );

        const call = getLastTauriInvokeCall('built_in_tools_execute_bash');
        expect(call?.payload).toEqual({
            request: expect.objectContaining({ timeoutMs: 15000 }),
        });
    });

    it('user sees a below-minimum request ignored instead of killing the command', async () => {
        const config = {
            ...DEFAULT_BASH_TOOL_CONFIG,
            defaultWorkingDirectory: 'D:/project',
            timeoutMs: 30000,
        };
        await executeBashTool({ command: 'dir' }, config, fakeContext({ requestedTimeoutMs: 0 }));

        const call = getLastTauriInvokeCall('built_in_tools_execute_bash');
        expect(call?.payload).toEqual({
            request: expect.objectContaining({ timeoutMs: 30000 }),
        });
    });

    it('user sees the model extend up to the executor limit when the config allows it', async () => {
        const config = {
            ...DEFAULT_BASH_TOOL_CONFIG,
            defaultWorkingDirectory: 'D:/project',
            timeoutMs: BASH_TOOL_TIMEOUT_MAX_MS,
        };
        await executeBashTool(
            { command: 'dir' },
            config,
            fakeContext({ requestedTimeoutMs: 600000 })
        );

        const call = getLastTauriInvokeCall('built_in_tools_execute_bash');
        expect(call?.payload).toEqual({
            request: expect.objectContaining({ timeoutMs: BASH_TOOL_TIMEOUT_MAX_MS }),
        });
    });

    it('user sees the configured timeout used when the model requests nothing', async () => {
        const config = {
            ...DEFAULT_BASH_TOOL_CONFIG,
            defaultWorkingDirectory: 'D:/project',
            timeoutMs: 22000,
        };
        await executeBashTool({ command: 'dir' }, config, fakeContext());

        const call = getLastTauriInvokeCall('built_in_tools_execute_bash');
        expect(call?.payload).toEqual({
            request: expect.objectContaining({ timeoutMs: 22000 }),
        });
    });

    it('user sees a zero timeout passed through to disable it', async () => {
        const config = {
            ...DEFAULT_BASH_TOOL_CONFIG,
            defaultWorkingDirectory: 'D:/project',
            timeoutMs: 0,
        };
        await executeBashTool({ command: 'dir' }, config, fakeContext());

        const call = getLastTauriInvokeCall('built_in_tools_execute_bash');
        expect(call?.payload).toEqual({
            request: expect.objectContaining({ timeoutMs: 0 }),
        });
    });

    it('user sees a model suggestion ignored when timeouts are disabled', async () => {
        const config = {
            ...DEFAULT_BASH_TOOL_CONFIG,
            defaultWorkingDirectory: 'D:/project',
            timeoutMs: 0,
        };
        await executeBashTool(
            { command: 'dir' },
            config,
            fakeContext({ requestedTimeoutMs: 5000 })
        );

        const call = getLastTauriInvokeCall('built_in_tools_execute_bash');
        expect(call?.payload).toEqual({
            request: expect.objectContaining({ timeoutMs: 0 }),
        });
    });

    it('user can request raw output when compression is enabled by default', async () => {
        const config = {
            ...parseBashToolConfig(null),
            defaultWorkingDirectory: 'D:/project',
            timeoutMs: 20000,
        };
        await executeBashTool(
            { command: 'git diff', rawOutput: true, workingDirectory: 'D:/other' },
            config,
            fakeContext()
        );

        const call = getLastTauriInvokeCall('built_in_tools_execute_bash');
        expect(call?.payload).toEqual({
            request: {
                executionId: expect.any(String),
                command: 'git diff',
                shell: 'powershell',
                workingDirectory: 'D:/other',
                allowedWorkingDirectories: [],
                timeoutMs: 20000,
                compactOutput: true,
                rawOutput: true,
            },
        });
    });
});

describe('user sees how long a shell command may run', () => {
    it('user sees the configured timeout advertised as the ceiling', async () => {
        const definition = await bashTool.buildToolDefinition('builtin__bash', {
            ...DEFAULT_BASH_TOOL_CONFIG,
            timeoutMs: 30000,
        });

        expect(definition).toMatchObject({
            name: 'builtin__bash',
            adaptiveTimeoutCeilingMs: 30000,
        });
    });

    it('user sees the executor limit advertised when the config allows it', async () => {
        const definition = await bashTool.buildToolDefinition(
            'builtin__bash',
            DEFAULT_BASH_TOOL_CONFIG
        );

        expect(definition.adaptiveTimeoutCeilingMs).toBe(BASH_TOOL_TIMEOUT_MAX_MS);
    });

    it('user sees no ceiling advertised when timeouts are disabled', async () => {
        const definition = await bashTool.buildToolDefinition('builtin__bash', {
            ...DEFAULT_BASH_TOOL_CONFIG,
            timeoutMs: 0,
        });

        expect(definition.adaptiveTimeoutCeilingMs).toBeUndefined();
    });

    it('user sees no ceiling advertised below the shared minimum', async () => {
        const definition = await bashTool.buildToolDefinition('builtin__bash', {
            ...DEFAULT_BASH_TOOL_CONFIG,
            timeoutMs: 500,
        });

        expect(definition.adaptiveTimeoutCeilingMs).toBeUndefined();
    });
});

describe('user approves a risky shell command', () => {
    it('user sees no approval when approval mode is never', async () => {
        await expect(
            createBashApprovalRequest(
                {
                    command: 'Write-Output "alpha"',
                    reason: 'Read a file',
                    workingDirectory: 'D:/Project/TouchAI',
                },
                {
                    ...DEFAULT_BASH_TOOL_CONFIG,
                    approvalMode: 'never',
                }
            )
        ).resolves.toBeNull();
    });

    it('user sees approval requested for risky commands and always mode', async () => {
        await expect(
            createBashApprovalRequest(
                {
                    command: 'Remove-Item test.txt',
                    reason: 'Need cleanup',
                    workingDirectory: 'D:/Project/TouchAI',
                },
                DEFAULT_BASH_TOOL_CONFIG
            )
        ).resolves.toMatchObject({
            title: '命令执行确认',
            reason: '命令可能删除文件或目录。',
            command: 'Remove-Item test.txt',
        });

        await expect(
            createBashApprovalRequest(
                {
                    command: 'Write-Output "alpha"',
                    reason: 'Need visibility',
                    workingDirectory: 'D:/Project/TouchAI',
                },
                {
                    ...DEFAULT_BASH_TOOL_CONFIG,
                    approvalMode: 'always',
                }
            )
        ).resolves.toMatchObject({
            title: '命令执行确认',
            reason: '当前配置要求所有 Bash 命令都必须先批准。',
            command: 'Write-Output "alpha"',
        });
    });

    it('user sees no approval for a safe command in high-risk mode', async () => {
        await expect(
            createBashApprovalRequest(
                {
                    command: 'Write-Output "alpha"',
                    reason: 'Need visibility',
                    workingDirectory: 'D:/Project/TouchAI',
                },
                DEFAULT_BASH_TOOL_CONFIG
            )
        ).resolves.toBeNull();
    });
});

describe('user runs the shell tool end to end', () => {
    it('user sees config parsing, semantics, approval, and execution applied in one call', async () => {
        mockBashExecute();

        expect(bashTool.parseConfig(null)).toEqual(DEFAULT_BASH_TOOL_CONFIG);
        expect(
            bashTool.buildConversationSemantic({
                command: '  Write-Output   "alpha"  ',
            })
        ).toEqual({
            action: 'run',
            target: 'Write-Output "alpha"',
        });
        await expect(
            createBashApprovalRequest(
                {
                    command: 'Remove-Item test.txt',
                    reason: 'Need cleanup',
                    workingDirectory: 'D:/Project/TouchAI',
                },
                DEFAULT_BASH_TOOL_CONFIG
            )
        ).resolves.toMatchObject({
            reason: '命令可能删除文件或目录。',
        });

        await expect(
            bashTool.execute(
                {
                    command: 'Write-Output "alpha"',
                    workingDirectory: 'D:/Project/TouchAI',
                },
                DEFAULT_BASH_TOOL_CONFIG,
                fakeContext({ callId: 'call-bash-tool' })
            )
        ).resolves.toMatchObject({
            status: 'success',
            isError: false,
        });
    });
});
