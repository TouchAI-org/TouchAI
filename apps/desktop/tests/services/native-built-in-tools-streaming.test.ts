import { closeTauriChannel, emitTauriChannelMessage, mockTauriCommand } from '@tests/utils/tauri';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { BuiltInBashExecutionRequest, BuiltInBashExecutionResponse } from '@/platform/native';
import { builtInTools } from '@/platform/native';

interface BuiltInBashOutputEvent {
    executionId: string;
    stream: 'stdout' | 'stderr';
    chunk: string;
    stdout: string;
    stderr: string;
    combinedOutput: string;
}

const executeBashWithStreaming = builtInTools.executeBash as unknown as (
    request: BuiltInBashExecutionRequest,
    options: {
        onOutputDelta: (event: BuiltInBashOutputEvent) => void;
    }
) => Promise<BuiltInBashExecutionResponse>;

afterEach(() => {
    vi.useRealTimers();
});

function resolveSerializedStreamChannel(payload: unknown): string {
    if (payload && typeof payload === 'object' && 'events' in payload) {
        return payload.events as string;
    }

    throw new Error('Expected built_in_tools_start_bash to receive an events channel');
}

describe('user runs a long command and watches its output', () => {
    it('user sees stdout and stderr arrive before the command finishes', async () => {
        const request: BuiltInBashExecutionRequest = {
            executionId: 'exec-stream-1',
            command: 'Write-Output "alpha"; Write-Error "beta"',
            timeoutMs: 10_000,
        };
        const finalResponse: BuiltInBashExecutionResponse = {
            command: request.command,
            shell: 'powershell',
            workingDirectory: 'D:/Project/TouchAI',
            exitCode: 0,
            success: true,
            timedOut: false,
            cancelled: false,
            durationMs: 1200,
            stdout: 'alpha',
            stderr: 'beta',
            combinedOutput: 'STDOUT:\nalpha\n\nSTDERR:\nbeta',
        };

        mockTauriCommand('built_in_tools_start_bash', async (payload: unknown) => {
            const stream = resolveSerializedStreamChannel(payload);
            emitTauriChannelMessage(stream, {
                kind: 'chunk',
                executionId: request.executionId,
                stream: 'stdout',
                chunk: 'alpha',
            });
            emitTauriChannelMessage(
                stream,
                {
                    kind: 'chunk',
                    executionId: request.executionId,
                    stream: 'stderr',
                    chunk: 'beta',
                },
                1
            );
            emitTauriChannelMessage(
                stream,
                {
                    kind: 'completed',
                    executionId: request.executionId,
                    response: finalResponse,
                },
                2
            );
            closeTauriChannel(stream, 3);

            return true;
        });

        const deltas: BuiltInBashOutputEvent[] = [];
        const response = await executeBashWithStreaming(request, {
            onOutputDelta: (event) => deltas.push(event),
        });

        expect(response).toEqual(finalResponse);
        expect(deltas).toEqual([
            {
                executionId: request.executionId,
                stream: 'stdout',
                chunk: 'alpha',
                stdout: 'alpha',
                stderr: '',
                combinedOutput: 'alpha',
            },
            {
                executionId: request.executionId,
                stream: 'stderr',
                chunk: 'beta',
                stdout: 'alpha',
                stderr: 'beta',
                combinedOutput: 'STDOUT:\nalpha\n\nSTDERR:\nbeta',
            },
        ]);
    });

    it('user stops receiving chunks once the command settles', async () => {
        const request: BuiltInBashExecutionRequest = {
            executionId: 'exec-stream-2',
            command: 'Write-Output "once"',
            timeoutMs: 10_000,
        };
        const finalResponse: BuiltInBashExecutionResponse = {
            command: request.command,
            shell: 'powershell',
            workingDirectory: 'D:/Project/TouchAI',
            exitCode: 0,
            success: true,
            timedOut: false,
            cancelled: false,
            durationMs: 900,
            stdout: 'once',
            stderr: '',
            combinedOutput: 'once',
        };

        let streamChannel = '';
        mockTauriCommand('built_in_tools_start_bash', async (payload: unknown) => {
            streamChannel = resolveSerializedStreamChannel(payload);
            emitTauriChannelMessage(streamChannel, {
                kind: 'chunk',
                executionId: request.executionId,
                stream: 'stdout',
                chunk: 'once',
            });
            emitTauriChannelMessage(
                streamChannel,
                {
                    kind: 'completed',
                    executionId: request.executionId,
                    response: finalResponse,
                },
                1
            );
            closeTauriChannel(streamChannel, 2);
            return true;
        });

        const deltas: BuiltInBashOutputEvent[] = [];
        await executeBashWithStreaming(request, {
            onOutputDelta: (event) => deltas.push(event),
        });

        expect(() =>
            emitTauriChannelMessage(streamChannel, {
                kind: 'chunk',
                executionId: request.executionId,
                stream: 'stdout',
                chunk: 'late',
            })
        ).not.toThrow();

        expect(deltas).toEqual([
            {
                executionId: 'exec-stream-2',
                stream: 'stdout',
                chunk: 'once',
                stdout: 'once',
                stderr: '',
                combinedOutput: 'once',
            },
        ]);
    });

    it('user gets no stream channel when no output handler is provided', async () => {
        const request: BuiltInBashExecutionRequest = {
            executionId: 'exec-stream-3',
            command: 'Write-Output "done"',
            timeoutMs: 10_000,
        };
        const finalResponse: BuiltInBashExecutionResponse = {
            command: request.command,
            shell: 'powershell',
            workingDirectory: 'D:/Project/TouchAI',
            exitCode: 0,
            success: true,
            timedOut: false,
            cancelled: false,
            durationMs: 300,
            stdout: 'done',
            stderr: '',
            combinedOutput: 'done',
        };

        mockTauriCommand('built_in_tools_execute_bash', async (payload: unknown) => {
            expect(payload).toEqual({
                request,
            });
            return finalResponse;
        });

        await expect(builtInTools.executeBash(request)).resolves.toEqual(finalResponse);
    });

    it('user does not see chunks from other executions and sees stderr-only output formatted', async () => {
        const request: BuiltInBashExecutionRequest = {
            executionId: 'exec-stream-4',
            command: 'Write-Error "boom"',
            timeoutMs: 10_000,
        };
        const finalResponse: BuiltInBashExecutionResponse = {
            command: request.command,
            shell: 'powershell',
            workingDirectory: 'D:/Project/TouchAI',
            exitCode: 1,
            success: false,
            timedOut: false,
            cancelled: false,
            durationMs: 700,
            stdout: '',
            stderr: 'boom',
            combinedOutput: 'STDERR:\nboom',
        };

        mockTauriCommand('built_in_tools_start_bash', async (payload: unknown) => {
            const stream = resolveSerializedStreamChannel(payload);
            emitTauriChannelMessage(stream, {
                kind: 'chunk',
                executionId: 'other-exec',
                stream: 'stdout',
                chunk: 'ignore-me',
            });
            emitTauriChannelMessage(
                stream,
                {
                    kind: 'chunk',
                    executionId: request.executionId,
                    stream: 'stderr',
                    chunk: 'boom',
                },
                1
            );
            emitTauriChannelMessage(
                stream,
                {
                    kind: 'completed',
                    executionId: request.executionId,
                    response: finalResponse,
                },
                2
            );
            closeTauriChannel(stream, 3);

            return true;
        });

        const deltas: BuiltInBashOutputEvent[] = [];
        const response = await executeBashWithStreaming(request, {
            onOutputDelta: (event) => deltas.push(event),
        });

        expect(response).toEqual(finalResponse);
        expect(deltas).toEqual([
            {
                executionId: request.executionId,
                stream: 'stderr',
                chunk: 'boom',
                stdout: '',
                stderr: 'boom',
                combinedOutput: 'STDERR:\nboom',
            },
        ]);
    });

    it('user is told the command failed when the backend reports a failed execution', async () => {
        const request: BuiltInBashExecutionRequest = {
            executionId: 'exec-stream-5',
            command: 'Write-Error "boom"',
            timeoutMs: 10_000,
        };

        mockTauriCommand('built_in_tools_start_bash', async (payload: unknown) => {
            const stream = resolveSerializedStreamChannel(payload);
            emitTauriChannelMessage(stream, {
                kind: 'failed',
                executionId: request.executionId,
                error: 'PowerShell failed',
            });
            closeTauriChannel(stream, 1);

            return true;
        });

        const deltas: BuiltInBashOutputEvent[] = [];

        await expect(
            executeBashWithStreaming(request, {
                onOutputDelta: (event) => deltas.push(event),
            })
        ).rejects.toThrow('PowerShell failed');
        expect(deltas).toEqual([]);
    });

    it('user sees empty output preserved when the backend emits an empty chunk', async () => {
        const request: BuiltInBashExecutionRequest = {
            executionId: 'exec-stream-6',
            command: 'Write-Output ""',
            timeoutMs: 10_000,
        };
        const finalResponse: BuiltInBashExecutionResponse = {
            command: request.command,
            shell: 'powershell',
            workingDirectory: 'D:/Project/TouchAI',
            exitCode: 0,
            success: true,
            timedOut: false,
            cancelled: false,
            durationMs: 200,
            stdout: '',
            stderr: '',
            combinedOutput: '',
        };

        mockTauriCommand('built_in_tools_start_bash', async (payload: unknown) => {
            const stream = resolveSerializedStreamChannel(payload);
            emitTauriChannelMessage(stream, {
                kind: 'chunk',
                executionId: request.executionId,
                stream: 'stdout',
                chunk: '',
            });
            emitTauriChannelMessage(
                stream,
                {
                    kind: 'completed',
                    executionId: request.executionId,
                    response: finalResponse,
                },
                1
            );

            return true;
        });

        const deltas: BuiltInBashOutputEvent[] = [];
        const response = await executeBashWithStreaming(request, {
            onOutputDelta: (event) => deltas.push(event),
        });

        expect(response).toEqual(finalResponse);
        expect(deltas).toEqual([
            {
                executionId: request.executionId,
                stream: 'stdout',
                chunk: '',
                stdout: '',
                stderr: '',
                combinedOutput: '',
            },
        ]);
    });

    it('user is told when the command cannot start', async () => {
        const request: BuiltInBashExecutionRequest = {
            executionId: 'exec-stream-7',
            command: 'Write-Output "noop"',
            timeoutMs: 10_000,
        };

        mockTauriCommand('built_in_tools_start_bash', async () => {
            throw new Error('channel registration failed');
        });

        await expect(
            executeBashWithStreaming(request, {
                onOutputDelta: () => undefined,
            })
        ).rejects.toThrow('channel registration failed');
    });

    it('user is told when no terminal event arrives before the watchdog deadline', async () => {
        vi.useFakeTimers();
        const request: BuiltInBashExecutionRequest = {
            executionId: 'exec-stream-8',
            command: 'Write-Output "late"',
            timeoutMs: 25,
        };

        mockTauriCommand('built_in_tools_start_bash', async () => true);
        let cancelledExecutionId: unknown;
        mockTauriCommand('built_in_tools_cancel_bash', async (payload: unknown) => {
            cancelledExecutionId = (payload as { executionId: string }).executionId;
            return true;
        });

        const responsePromise = executeBashWithStreaming(request, {
            onOutputDelta: () => undefined,
        });
        const rejectionExpectation = expect(responsePromise).rejects.toThrow(
            'Bash execution ended without a terminal event'
        );

        await vi.runAllTimersAsync();

        await rejectionExpectation;
        expect(cancelledExecutionId).toBe(request.executionId);
    });

    it('user receives completion after 30 seconds when execution has no timeout', async () => {
        vi.useFakeTimers();
        const request: BuiltInBashExecutionRequest = {
            executionId: 'exec-unlimited',
            command: 'Write-Output "done"',
            timeoutMs: 0,
        };
        const finalResponse: BuiltInBashExecutionResponse = {
            command: request.command,
            shell: 'powershell',
            workingDirectory: null,
            exitCode: 0,
            success: true,
            timedOut: false,
            cancelled: false,
            durationMs: 31_000,
            stdout: 'done',
            stderr: '',
            combinedOutput: 'done',
        };
        mockTauriCommand('built_in_tools_start_bash', async (payload: unknown) => {
            const stream = resolveSerializedStreamChannel(payload);
            setTimeout(() => {
                emitTauriChannelMessage(stream, {
                    kind: 'completed',
                    executionId: request.executionId,
                    response: finalResponse,
                });
            }, 31_000);
            return true;
        });

        const completion = expect(
            executeBashWithStreaming(request, { onOutputDelta: () => undefined })
        ).resolves.toEqual(finalResponse);
        await vi.advanceTimersByTimeAsync(31_000);
        await completion;
    });

    it('user sees a bounded live preview with the beginning and latest Unicode output', async () => {
        const request: BuiltInBashExecutionRequest = {
            executionId: 'exec-verbose',
            command: 'Write-Output "many lines"',
        };
        mockTauriCommand('built_in_tools_start_bash', async (payload: unknown) => {
            const stream = resolveSerializedStreamChannel(payload);
            const chunks = ['HEAD', ...Array<string>(128).fill('中🙂'.repeat(2048)), '🙂TAIL'];
            chunks.forEach((chunk, index) => {
                emitTauriChannelMessage(
                    stream,
                    { kind: 'chunk', executionId: request.executionId, stream: 'stdout', chunk },
                    index
                );
            });
            emitTauriChannelMessage(
                stream,
                { kind: 'failed', executionId: request.executionId, error: 'Command ended' },
                chunks.length
            );
            return true;
        });

        let lastOutput = '';
        await expect(
            executeBashWithStreaming(request, {
                onOutputDelta: (event) => {
                    lastOutput = event.stdout;
                },
            })
        ).rejects.toThrow('Command ended');

        expect(lastOutput.length).toBeLessThan(128 * 1024);
        expect(lastOutput.startsWith('HEAD')).toBe(true);
        expect(lastOutput.endsWith('🙂TAIL')).toBe(true);
        expect(lastOutput).toMatch(/output truncated/i);
        expect(lastOutput).not.toMatch(/[\uD800-\uDFFF]/u);
    });

    it('user sees a terminal event accepted after the shell timeout but within the cleanup grace', async () => {
        vi.useFakeTimers();
        const request: BuiltInBashExecutionRequest = {
            executionId: 'exec-stream-9',
            command: 'Write-Output "late-terminal"',
            timeoutMs: 25,
        };
        const finalResponse: BuiltInBashExecutionResponse = {
            command: request.command,
            shell: 'powershell',
            workingDirectory: 'D:/Project/TouchAI',
            exitCode: null,
            success: false,
            timedOut: true,
            cancelled: false,
            durationMs: 2_100,
            stdout: 'late-terminal',
            stderr: '',
            combinedOutput: 'late-terminal',
        };

        mockTauriCommand('built_in_tools_start_bash', async (payload: unknown) => {
            const stream = resolveSerializedStreamChannel(payload);
            setTimeout(() => {
                emitTauriChannelMessage(stream, {
                    kind: 'completed',
                    executionId: request.executionId,
                    response: finalResponse,
                });
            }, 2_000);

            return true;
        });

        const responsePromise = executeBashWithStreaming(request, {
            onOutputDelta: () => undefined,
        });

        await vi.advanceTimersByTimeAsync(2_001);

        await expect(responsePromise).resolves.toEqual(finalResponse);
    }, 30_000);

    it('user can cancel a running command', async () => {
        mockTauriCommand('built_in_tools_cancel_bash', async (payload: unknown) => {
            expect(payload).toEqual({
                executionId: 'exec-stream-cancel',
            });
            return true;
        });

        await expect(builtInTools.cancelBash('exec-stream-cancel')).resolves.toBe(true);
    });
});
