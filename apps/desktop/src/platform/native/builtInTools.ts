import { Channel } from '@tauri-apps/api/core';

import { log } from '@/platform/diagnostics';

import { invoke } from './invoke';
import type {
    BuiltInBashEvent,
    BuiltInBashExecutionRequest,
    BuiltInBashExecutionResponse,
    BuiltInBashOutputDelta,
    BuiltInCommandShell,
} from './types';

interface ExecuteBashOptions {
    onOutputDelta?: (event: BuiltInBashOutputDelta) => void;
}

// The native executor clamps finite deadlines to this limit and bounds pipe cleanup.
const MAX_BASH_TIMEOUT_MS = 120_000;
const STREAM_TERMINATION_GRACE_MS = 5_000;
const LIVE_STREAM_HALF_LIMIT = 32 * 1024;
const TRUNCATED_OUTPUT = '\n...[output truncated]...\n';

function appendLiveOutput(current: string, chunk: string): string {
    const output = current + chunk;
    if (output.length <= LIVE_STREAM_HALF_LIMIT * 2) {
        return output;
    }

    // Cut only between code points. Chunks are already decoded by the native reader.
    let headEnd = LIVE_STREAM_HALF_LIMIT;
    let tailStart = output.length - LIVE_STREAM_HALF_LIMIT + TRUNCATED_OUTPUT.length;
    if ((output.charCodeAt(headEnd) & 0xfc00) === 0xdc00) headEnd--;
    if ((output.charCodeAt(tailStart) & 0xfc00) === 0xdc00) tailStart++;
    return output.slice(0, headEnd) + TRUNCATED_OUTPUT + output.slice(tailStart);
}

function combineBashOutput(stdout: string, stderr: string): string {
    if (stdout && stderr) {
        return `STDOUT:\n${stdout}\n\nSTDERR:\n${stderr}`;
    }

    if (stdout) {
        return stdout;
    }

    if (stderr) {
        return `STDERR:\n${stderr}`;
    }

    return '';
}

/**
 * 原生内置工具桥接层。
 */
export const builtInTools = {
    availableShells(): Promise<BuiltInCommandShell[]> {
        return invoke('built_in_tools_available_shells');
    },
    async executeBash(
        request: BuiltInBashExecutionRequest,
        options: ExecuteBashOptions = {}
    ): Promise<BuiltInBashExecutionResponse> {
        if (!options.onOutputDelta) {
            return invoke('built_in_tools_execute_bash', {
                request,
            });
        }

        let stdout = '';
        let stderr = '';
        return new Promise<BuiltInBashExecutionResponse>((resolve, reject) => {
            let settled = false;
            let watchdog: ReturnType<typeof setTimeout> | undefined;
            const finish = () => {
                if (settled) return false;
                settled = true;
                clearTimeout(watchdog);
                events.onmessage = () => undefined;
                stdout = '';
                stderr = '';
                return true;
            };
            const events = new Channel<BuiltInBashEvent>((payload) => {
                if (!payload || settled || payload.executionId !== request.executionId) return;

                if (payload.kind === 'chunk') {
                    if (payload.stream === 'stdout') {
                        stdout = appendLiveOutput(stdout, payload.chunk);
                    } else {
                        stderr = appendLiveOutput(stderr, payload.chunk);
                    }

                    options.onOutputDelta?.({
                        executionId: payload.executionId,
                        stream: payload.stream,
                        chunk: payload.chunk,
                        stdout,
                        stderr,
                        combinedOutput: combineBashOutput(stdout, stderr),
                    });
                    return;
                }

                finish();
                if (payload.kind === 'completed') resolve(payload.response);
                else reject(new Error(payload.error));
            });
            if (request.timeoutMs !== 0) {
                const timeout = Math.min(
                    request.timeoutMs ?? MAX_BASH_TIMEOUT_MS,
                    MAX_BASH_TIMEOUT_MS
                );
                watchdog = setTimeout(() => {
                    if (!finish()) return;
                    void builtInTools.cancelBash(request.executionId).catch((error) => {
                        log.warn(
                            '[BashTool] Failed to cancel execution after stream timeout',
                            error
                        );
                    });
                    reject(new Error('Bash execution ended without a terminal event'));
                }, timeout + STREAM_TERMINATION_GRACE_MS);
            }
            void invoke('built_in_tools_start_bash', { request, events }).catch((error) => {
                if (finish()) reject(error);
            });
        });
    },
    cancelBash(executionId: string): Promise<boolean> {
        return invoke('built_in_tools_cancel_bash', { executionId });
    },
} as const;
