// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { resolveToolPermissionDecision } from '@/config/permissions';
import {
    type BuiltInBashExecutionRequest,
    type BuiltInBashExecutionResponse,
    type BuiltInBashOutputDelta,
    type BuiltInCommandShell,
    native,
} from '@/platform/native';
import { detectDesktopPlatform } from '@/utils/platform';
import { normalizeOptionalString, truncateText } from '@/utils/text';
import { clampTimeoutMs, resolveAdaptiveTimeoutCeilingMs } from '@/utils/timeouts';

import {
    type BaseBuiltInToolExecutionContext,
    BuiltInTool,
    type BuiltInToolConversationSemantic,
    type BuiltInToolExecutionResult,
    type BuiltInToolGroup,
} from '../../contracts/builtin';
import type { AiToolDefinition, ToolApprovalRequest } from '../../contracts/events';
import type { ToolMessages } from '../../contracts/host';
import { parseToolArguments } from '../../execution/schema';
import {
    BASH_SHELL_INPUT_SCHEMA,
    BASH_TOOL_DESCRIPTION,
    BASH_TOOL_INPUT_SCHEMA,
    BASH_TOOL_NAME,
    BASH_TOOL_TIMEOUT_DISABLED,
    bashApprovalPayloadSchema,
    type BashCommandContext,
    type BashToolConfig,
    DEFAULT_BASH_TOOL_CONFIG,
    HIGH_RISK_RULES,
} from './constants';
import { createBashOperations } from './operations.io';
import {
    bashShellName,
    type BashShellPreference,
    resolveBashShellPreference,
} from './shellPreference';

export function createBashTools(input: {
    messages: ToolMessages;
    getShellPreference?(): BashShellPreference;
    warn?(message: string, error: unknown): void;
}): BuiltInToolGroup {
    const { t, tt } = input.messages;
    const platform = detectDesktopPlatform();
    const shellNames = { windows: 'Windows', macos: 'macOS', linux: 'Linux', unknown: 'unknown' };
    const platformDescription = `Platform: ${shellNames[platform]}. ${
        platform === 'windows'
            ? 'Automatic selection prefers Git Bash, then PowerShell 7 (pwsh.exe), then Windows PowerShell 5.1 (powershell.exe). bash means Git Bash.'
            : platform === 'macos'
              ? 'Automatic selection prefers Zsh, Bash, sh, then PowerShell 7. Use POSIX paths.'
              : 'Automatic selection prefers Bash, Zsh, sh, then PowerShell 7. Use POSIX paths.'
    }`;
    const isPosixShell = (shell?: BuiltInCommandShell) =>
        shell === 'bash' || shell === 'zsh' || shell === 'sh';
    const {
        formatBashToolResult,
        parseBashToolConfig,
        resolveCommandContext: resolveArguments,
        truncateOutput,
    } = createBashOperations(input.messages);
    let shellContextPromise:
        | Promise<{
              available: BuiltInCommandShell[];
              defaultShell: BuiltInCommandShell | undefined;
          }>
        | undefined;
    function resolveShellContext() {
        if (!shellContextPromise) {
            const preference = resolveBashShellPreference(
                input.getShellPreference?.() ?? 'auto',
                platform
            );
            shellContextPromise = native.builtInTools.availableShells().then((available) => ({
                available,
                defaultShell: preference === 'auto' ? available[0] : preference,
            }));
        }
        return shellContextPromise;
    }
    async function resolveCommandContext(args: Record<string, unknown>, config: BashToolConfig) {
        const command = await resolveArguments(args, config);
        if (command.shell) return command;
        return { ...command, shell: (await resolveShellContext()).defaultShell };
    }
    function buildBashConversationSemantic(
        args: Record<string, unknown>
    ): BuiltInToolConversationSemantic {
        return {
            action: 'run',
            target: truncateText(
                normalizeOptionalString(args.command, { collapseWhitespace: true }) || '命令',
                120
            ),
        };
    }

    /**
     * 流式输出合并窗口。
     *
     * 原生读取循环按很小的粒度推送 chunk，逐行输出的命令每秒可以产生几百个 chunk。
     * 如果每个 chunk 都直接生成一次 `result_delta`，会话快照发布会持续克隆整段历史，
     * 并让整棵会话树按 chunk 频率重渲染，渲染进程被占满后窗口尺寸同步等交互都会卡住。
     * 这里以固定窗口合并 UI 可见的输出快照：先到的那次立即展示，窗口内后续 chunk 合并成一次补发。
     */
    const STREAM_RESULT_DELTA_INTERVAL_MS = 100;

    interface StreamResultDeltaEmitter<TDelta> {
        push(delta: TDelta): void;
        flush(): void;
        cancel(): void;
    }

    function createStreamResultDeltaEmitter<TDelta>(
        emit: (delta: TDelta) => void,
        intervalMs = STREAM_RESULT_DELTA_INTERVAL_MS
    ): StreamResultDeltaEmitter<TDelta> {
        // 使用负无穷确保首个 chunk 一定走前导发送，不受运行时钟起点影响。
        let lastEmitAt = Number.NEGATIVE_INFINITY;
        let pendingDelta: TDelta | null = null;
        let trailingTimer: ReturnType<typeof setTimeout> | null = null;

        function clearTrailingTimer() {
            if (trailingTimer === null) {
                return;
            }

            clearTimeout(trailingTimer);
            trailingTimer = null;
        }

        function emitPendingDelta() {
            const delta = pendingDelta;
            pendingDelta = null;
            if (delta === null) {
                return;
            }

            lastEmitAt = Date.now();
            emit(delta);
        }

        function push(delta: TDelta) {
            const now = Date.now();
            if (trailingTimer === null && now - lastEmitAt >= intervalMs) {
                lastEmitAt = now;
                emit(delta);
                return;
            }

            pendingDelta = delta;
            if (trailingTimer !== null) {
                return;
            }

            trailingTimer = setTimeout(
                () => {
                    trailingTimer = null;
                    emitPendingDelta();
                },
                Math.max(0, intervalMs - (now - lastEmitAt))
            );
        }

        return {
            push,
            flush: () => {
                clearTrailingTimer();
                emitPendingDelta();
            },
            cancel: () => {
                clearTrailingTimer();
                pendingDelta = null;
            },
        };
    }

    function throwIfCancelled(signal?: AbortSignal): void {
        if (signal?.aborted) {
            throw new DOMException('request_cancelled', 'AbortError');
        }
    }

    async function executeCancelableBash(
        request: BuiltInBashExecutionRequest,
        signal?: AbortSignal,
        onOutputDelta?: (event: BuiltInBashOutputDelta) => void,
        onCancel?: () => void
    ) {
        throwIfCancelled(signal);

        let cancelIssued = false;
        const handleAbort = () => {
            cancelIssued = true;
            onCancel?.();
            void native.builtInTools.cancelBash(request.executionId).catch((error) => {
                input.warn?.('[BashTool] Failed to cancel native bash execution', error);
            });
        };

        if (signal) {
            signal.addEventListener('abort', handleAbort, { once: true });
        }

        try {
            const response = await native.builtInTools.executeBash(request, {
                onOutputDelta: onOutputDelta
                    ? (event) => {
                          if (!signal?.aborted) onOutputDelta(event);
                      }
                    : undefined,
            });
            if (cancelIssued || response.cancelled) {
                throw new DOMException('request_cancelled', 'AbortError');
            }

            throwIfCancelled(signal);
            return response;
        } catch (error) {
            if (cancelIssued || signal?.aborted) {
                throw new DOMException('request_cancelled', 'AbortError');
            }

            throw error;
        } finally {
            signal?.removeEventListener('abort', handleAbort);
        }
    }

    function createStreamingBashResponseSnapshot(
        commandContext: BashCommandContext,
        outputDelta: BuiltInBashOutputDelta,
        startedAt: number
    ): BuiltInBashExecutionResponse {
        return {
            command: commandContext.command,
            shell: commandContext.shell ?? 'auto',
            workingDirectory: commandContext.workingDirectory,
            exitCode: null,
            success: false,
            timedOut: false,
            cancelled: false,
            durationMs: Date.now() - startedAt,
            stdout: outputDelta.stdout,
            stderr: outputDelta.stderr,
            combinedOutput: outputDelta.combinedOutput,
        };
    }

    /**
     * 根据审批策略和命令内容决定是否请求用户同意。
     *
     * @param args 工具参数。
     * @param config 当前 Bash 工具配置。
     * @returns 审批请求；无需审批时返回 `null`。
     */
    function createBashApprovalRequest(
        args: Record<string, unknown>,
        config: BashToolConfig,
        permissionMode: BaseBuiltInToolExecutionContext['permissionMode'] = 'ask'
    ): Promise<ToolApprovalRequest | null> {
        const parsedApprovalPayload = parseToolArguments(
            BASH_TOOL_NAME,
            bashApprovalPayloadSchema,
            args
        );
        return resolveCommandContext(args, config).then((commandContext) => {
            const requestedReason =
                parsedApprovalPayload.reason ?? parsedApprovalPayload.description ?? '';
            if (resolveToolPermissionDecision(permissionMode ?? 'ask', 'command') === 'allow') {
                return null;
            }

            const riskReason = HIGH_RISK_RULES.find((rule) =>
                rule.pattern.test(commandContext.command)
            )?.reason;
            const approvalReason = isPosixShell(commandContext.shell)
                ? platform === 'windows' && commandContext.shell === 'bash'
                    ? t('builtInTools.bash.gitBashApproval')
                    : t('builtInTools.bash.shellApproval', {
                          shell: bashShellName(commandContext.shell!, platform),
                      })
                : (riskReason && tt(riskReason)) || t('builtInTools.bash.permissionRequired');

            if (!approvalReason) {
                return null;
            }

            return {
                title: tt('命令执行确认'),
                description: requestedReason,
                command: isPosixShell(commandContext.shell)
                    ? `${bashShellName(commandContext.shell!, platform)}\n${commandContext.command}\n${commandContext.workingDirectory}`
                    : commandContext.command,
                riskLabel: '',
                reason: approvalReason,
                commandLabel: '',
                approveLabel: tt('批准'),
                rejectLabel: tt('拒绝'),
                enterHint: 'Enter',
                escHint: 'Esc',
                keyboardApproveDelayMs: 450,
            };
        });
    }

    /**
     * 执行 Bash 工具，并把原生执行结果格式化成统一文本输出。
     *
     * @param args 工具参数。
     * @param config 当前 Bash 工具配置。
     * @param context 当前执行上下文。
     * @returns 标准化后的工具执行结果。
     */
    async function executeBashTool(
        args: Record<string, unknown>,
        config: BashToolConfig,
        context: BaseBuiltInToolExecutionContext
    ): Promise<BuiltInToolExecutionResult> {
        const commandContext = await resolveCommandContext(args, config);

        // 用户配置的超时既是本次执行的默认值，也是硬上限：模型只能收紧。
        // 配置为 0 表示不设超时，此时忽略模型建议（工具目录也不会给它 `_meta`）。
        const effectiveTimeout =
            config.timeoutMs > 0
                ? clampTimeoutMs(context.requestedTimeoutMs, config.timeoutMs, config.timeoutMs)
                : BASH_TOOL_TIMEOUT_DISABLED;

        const startedAt = Date.now();
        const streamEmitter = createStreamResultDeltaEmitter<BuiltInBashOutputDelta>(
            (outputDelta) => {
                const snapshot = createStreamingBashResponseSnapshot(
                    commandContext,
                    outputDelta,
                    startedAt
                );
                context.emitToolEvent?.({
                    type: 'result_delta',
                    callId: context.callId,
                    result: formatBashToolResult(snapshot, commandContext, config.maxOutputChars),
                });
            }
        );

        // 只有调用方需要工具事件时才走流式 IPC；否则保留普通的一元调用，
        // 避免无监听方时额外创建 channel 和 watchdog。
        const onOutputDelta = context.emitToolEvent
            ? (outputDelta: BuiltInBashOutputDelta) => {
                  streamEmitter.push(outputDelta);
              }
            : undefined;

        let response: BuiltInBashExecutionResponse;
        try {
            response = await executeCancelableBash(
                {
                    executionId: crypto.randomUUID(),
                    command: commandContext.command,
                    workingDirectory: commandContext.workingDirectory,
                    timeoutMs: effectiveTimeout,
                    compactOutput: config.compactOutput,
                    rawOutput: commandContext.rawOutput,
                    ...(commandContext.shell ? { shell: commandContext.shell } : {}),
                    allowedWorkingDirectories: config.allowedWorkingDirectories,
                },
                context.signal,
                onOutputDelta,
                streamEmitter.cancel
            );
        } catch (error) {
            // 失败或取消时不再补发半成品输出，最终状态由调用方统一收尾。
            streamEmitter.cancel();
            const code = error instanceof Error ? error.message : error;
            const missingShells: Record<string, BuiltInCommandShell> = {
                BASH_UNAVAILABLE: 'bash',
                GIT_BASH_UNAVAILABLE: 'bash',
                POWERSHELL_7_UNAVAILABLE: 'pwsh',
                ZSH_UNAVAILABLE: 'zsh',
                SH_UNAVAILABLE: 'sh',
                WINDOWS_POWERSHELL_UNAVAILABLE: 'powershell',
            };
            const missingShell =
                typeof code === 'string' &&
                Object.prototype.hasOwnProperty.call(missingShells, code)
                    ? missingShells[code]
                    : undefined;
            let message: string | undefined;
            if (missingShell) {
                message = t('builtInTools.bash.error.shellUnavailable', {
                    shell: bashShellName(missingShell, platform),
                });
            } else if (code === 'SCRIPT_SHELL_UNAVAILABLE') {
                message = t('builtInTools.bash.error.noShellAvailable');
            }
            if (message) {
                return {
                    result: message,
                    errorMessage: message,
                    isError: true,
                    status: 'error',
                    sideEffect: 'none',
                };
            }
            throw error;
        }
        streamEmitter.flush();

        const result = formatBashToolResult(response, commandContext, config.maxOutputChars);

        if (response.timedOut) {
            return {
                result,
                isError: true,
                status: 'timeout',
                errorMessage: t('builtInTools.bash.error.timeout'),
            };
        }

        if (!response.success) {
            return {
                result,
                isError: true,
                status: 'error',
                errorMessage:
                    truncateOutput(response.combinedOutput.trim(), config.maxOutputChars) ||
                    t('builtInTools.bash.error.exitCode', {
                        exitCode: response.exitCode ?? 'none',
                    }),
            };
        }

        return {
            result,
            isError: false,
            status: 'success',
        };
    }

    /**
     * Bash 工具。
     */
    class BashTool extends BuiltInTool<BashToolConfig> {
        readonly id = 'bash' as const;
        readonly displayName = 'Bash';
        readonly description = `${BASH_TOOL_DESCRIPTION} ${platformDescription}`;
        readonly inputSchema = BASH_TOOL_INPUT_SCHEMA;
        readonly defaultConfig = DEFAULT_BASH_TOOL_CONFIG;

        /**
         * 用户配置的超时同时是模型可建议区间的上限：模型只能收紧本次执行。
         */
        override async buildToolDefinition(
            namespacedName: string,
            config: BashToolConfig
        ): Promise<AiToolDefinition> {
            const { available, defaultShell: shell } = await resolveShellContext();
            const name = shell && bashShellName(shell, platform);
            const syntax =
                shell === 'sh'
                    ? 'POSIX sh'
                    : shell === 'zsh'
                      ? 'Zsh'
                      : shell === 'bash'
                        ? 'Bash'
                        : 'PowerShell';
            const defaultDescription = !shell
                ? 'No supported script interpreter is available.'
                : available.includes(shell)
                  ? `Default shell for this turn: ${name} (shell: "${shell}"). Write ${syntax} syntax when omitting shell.`
                  : `The saved default ${name} is unavailable. Select an available shell explicitly and write its syntax.`;
            return {
                name: namespacedName,
                description: `${this.description} ${defaultDescription}`,
                input_schema: {
                    ...this.inputSchema,
                    properties: {
                        ...this.inputSchema.properties,
                        ...(available.length
                            ? { shell: { ...BASH_SHELL_INPUT_SCHEMA, enum: available } }
                            : {}),
                    },
                },
                adaptiveTimeoutCeilingMs: resolveAdaptiveTimeoutCeilingMs(config.timeoutMs),
            };
        }

        override async prepareForTurn() {
            return createBashTools(input)[0] as BashTool;
        }

        override parseConfig(configJson: string | null): BashToolConfig {
            return parseBashToolConfig(configJson);
        }

        override buildApprovalRequest(
            args: Record<string, unknown>,
            config: BashToolConfig,
            _name: string,
            context: BaseBuiltInToolExecutionContext
        ) {
            return createBashApprovalRequest(args, config, context.permissionMode);
        }

        override buildConversationSemantic(args: Record<string, unknown>) {
            return buildBashConversationSemantic(args);
        }

        override execute(
            args: Record<string, unknown>,
            config: BashToolConfig,
            context: BaseBuiltInToolExecutionContext
        ) {
            return executeBashTool(args, config, context);
        }
    }

    return [new BashTool()];
}
