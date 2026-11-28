// Copyright (c) 2026. 千诚. Licensed under GPL v3

import type { AiToolDefinition } from '../../contracts/events';
import {
    nonEmptyTrimmedStringSchema,
    optionalIntegerInRangeSchema,
    optionalTrimmedStringSchema,
    z,
} from '../../execution/schema';
import type { BashShellPreference } from './shellPreference';

export const BASH_TOOL_NAME = 'Bash';

/**
 * Bash 单次执行允许的超时上限（毫秒）。
 *
 * 必须与 Rust 侧 `core::built_in_tools::bash` 的 `MAX_TIMEOUT_MS` 保持一致：
 * 这里是本地配置与模型建议超时的共同封顶值，任一侧更小都会造成静默截断。
 */
export const BASH_TOOL_TIMEOUT_MAX_MS = 120000;

/**
 * Bash 的“不设超时”配置值。
 *
 * 与常见 CLI 语义一致：`0` 表示关闭超时，命令只受用户取消约束，
 * 用于人工确认过的长任务；正数则视为单次执行上限。
 */
export const BASH_TOOL_TIMEOUT_DISABLED = 0;

/**
 * Bash 工具的审批策略。
 */
export type BashApprovalMode = 'high_risk' | 'always' | 'never';

/**
 * Bash 工具的持久化配置。
 */
export interface BashToolConfig {
    approvalMode: BashApprovalMode;
    defaultWorkingDirectory: string;
    allowedWorkingDirectories: string[];
    timeoutMs: number;
    maxOutputChars: number;
    compactOutput: boolean;
}

/**
 * 一次命令执行在真正落地前的标准化上下文。
 */
export interface BashCommandContext {
    command: string;
    workingDirectory: string;
    rawOutput: boolean;
    shell?: Exclude<BashShellPreference, 'auto'>;
}

/**
 * Bash 工具默认配置。
 */
export const DEFAULT_BASH_TOOL_CONFIG: BashToolConfig = {
    approvalMode: 'high_risk',
    defaultWorkingDirectory: '',
    allowedWorkingDirectories: [],
    // 与参考实现保持一致的前台默认值：2 分钟。
    timeoutMs: BASH_TOOL_TIMEOUT_MAX_MS,
    maxOutputChars: 12000,
    compactOutput: true,
};

const contentSearchText = (max: number) =>
    z
        .string()
        .max(max)
        .refine((text) => text.trim() && !text.includes('\0'));
export const bashContentSearchSchema = z.object({
    pattern: contentSearchText(4096),
    glob: contentSearchText(1024).optional(),
    literal: z.boolean().optional(),
    ignoreCase: z.boolean().optional(),
});
const bashArguments = z.object({
    command: nonEmptyTrimmedStringSchema.optional(),
    shell: z.enum(['bash', 'zsh', 'sh', 'pwsh', 'powershell']).optional(),
    search: bashContentSearchSchema.optional(),
    workingDirectory: optionalTrimmedStringSchema,
    rawOutput: z.boolean().optional(),
});

const hasOneCommand = (input: z.infer<typeof bashArguments>) =>
    input.search ? input.command === undefined && input.shell === undefined : !!input.command;
const commandChoice = 'Provide either a script with an optional shell or a content search.';
export const bashCommandContextSchema = bashArguments.refine(hasOneCommand, commandChoice);

export const bashApprovalPayloadSchema = bashArguments
    .extend({ reason: optionalTrimmedStringSchema, description: optionalTrimmedStringSchema })
    .refine(hasOneCommand, commandChoice);

export const bashToolConfigSchema = z
    .object({
        approvalMode: z.enum(['high_risk', 'always', 'never']).optional().catch(undefined),
        defaultWorkingDirectory: optionalTrimmedStringSchema.catch(undefined),
        allowedWorkingDirectories: z
            .preprocess((value) => {
                if (!Array.isArray(value)) {
                    return undefined;
                }

                return value;
            }, z.array(nonEmptyTrimmedStringSchema).optional())
            .catch(undefined),
        // 0 表示不设超时（见 BASH_TOOL_TIMEOUT_DISABLED），正数则收敛到执行器上限。
        timeoutMs: optionalIntegerInRangeSchema(
            BASH_TOOL_TIMEOUT_DISABLED,
            BASH_TOOL_TIMEOUT_MAX_MS
        ).catch(undefined),
        maxOutputChars: optionalIntegerInRangeSchema(1000, 50000).catch(undefined),
        compactOutput: z.boolean().optional().catch(undefined),
    })
    .transform(
        (value): BashToolConfig => ({
            approvalMode: value.approvalMode ?? DEFAULT_BASH_TOOL_CONFIG.approvalMode,
            defaultWorkingDirectory:
                value.defaultWorkingDirectory ?? DEFAULT_BASH_TOOL_CONFIG.defaultWorkingDirectory,
            allowedWorkingDirectories:
                value.allowedWorkingDirectories && value.allowedWorkingDirectories.length > 0
                    ? value.allowedWorkingDirectories
                    : DEFAULT_BASH_TOOL_CONFIG.allowedWorkingDirectories,
            timeoutMs: value.timeoutMs ?? DEFAULT_BASH_TOOL_CONFIG.timeoutMs,
            maxOutputChars: value.maxOutputChars ?? DEFAULT_BASH_TOOL_CONFIG.maxOutputChars,
            compactOutput: value.compactOutput ?? DEFAULT_BASH_TOOL_CONFIG.compactOutput,
        })
    );

// 这里只做保守的高风险启发式识别；
// 真正是否批准仍交给用户确认，避免误判导致完全阻断可用命令。
export const HIGH_RISK_RULES: Array<{ pattern: RegExp; reason: string }> = [
    { pattern: /\b(remove-item|del|erase|rm)\b/i, reason: '命令可能删除文件或目录。' },
    { pattern: /\b(git\s+reset|git\s+clean)\b/i, reason: '命令可能重置或清理 Git 工作区。' },
    {
        pattern: /\b(copy-item|move-item|rename-item|new-item|set-content|add-content|out-file)\b/i,
        reason: '命令可能修改或覆盖文件内容。',
    },
    { pattern: />\s*[^>]/, reason: '命令包含输出重定向，可能覆写文件。' },
    {
        pattern: /\b(reg\s+(add|delete)|shutdown|restart-computer|stop-computer|format-volume)\b/i,
        reason: '命令可能修改系统配置或影响设备状态。',
    },
];

/**
 * 暴露给模型的 Bash 工具说明。
 */
export const BASH_TOOL_DESCRIPTION = [
    'Execute terminal commands in the real local environment.',
    'The default interpreter is selected from the user settings before command generation. Use the syntax of the default shell advertised for this turn.',
    'Select `shell` explicitly when a script requires a different supported interpreter. An unavailable explicit interpreter fails; commands are never retried in another shell. Bash, Zsh and sh run without automatic RTK rewriting.',
    'For multiline text in PowerShell, prefer here-strings such as `@\'...\'@` or `@"..."@` instead of `\\n` escape sequences.',
    'For content/code search, use `search` with `workingDirectory` to run the bundled `rg` (ripgrep) directly. It respects .gitignore and returns up to 100 matching lines in total. If the result is truncated, refine the pattern or glob. Example: `{"search":{"pattern":"TODO","glob":"*.ts","literal":true},"reason":"Find TODO comments"}`. Supply either `search` or `command`.',
].join(' ');

/**
 * 暴露给模型的 Bash 工具输入 schema。
 */
export const BASH_SHELL_INPUT_SCHEMA = {
    type: 'string' as const,
    enum: ['bash', 'zsh', 'sh', 'pwsh', 'powershell'],
    description:
        'Script interpreter; omit to use the default advertised for this turn. pwsh is PowerShell 7, powershell is Windows PowerShell 5.1. sh uses POSIX syntax. Omit when using search.',
};
export const BASH_TOOL_INPUT_SCHEMA: AiToolDefinition['input_schema'] = {
    type: 'object',
    properties: {
        command: {
            type: 'string',
            description: 'The script to execute using the selected shell. Omit when using search.',
        },
        shell: BASH_SHELL_INPUT_SCHEMA,
        search: {
            type: 'object',
            description:
                'Search file contents under the working directory with ripgrep. Omit command when using search.',
            properties: {
                pattern: {
                    type: 'string',
                    minLength: 1,
                    maxLength: 4096,
                    description: 'Regular expression or literal text to match.',
                },
                glob: {
                    type: 'string',
                    minLength: 1,
                    maxLength: 1024,
                    description: 'Optional file filter, for example *.ts.',
                },
                literal: { type: 'boolean', description: 'Match the pattern as literal text.' },
                ignoreCase: { type: 'boolean', description: 'Ignore letter case.' },
            },
            required: ['pattern'],
        },
        reason: {
            type: 'string',
            description:
                'Required user-facing explanation for the approval UI: explain why this command is needed, what it will do, and any important impact or risk.',
        },
        workingDirectory: {
            type: 'string',
            description: 'Optional working directory inside the configured allowlist.',
        },
        rawOutput: {
            type: 'boolean',
            description:
                'Skip automatic RTK compression for this PowerShell call. Use for scripts containing only native cmdlets such as Write-Output, or when exact output matters. If the command ran before, this runs it again. Output limits still apply.',
            default: false,
        },
    },
    required: ['reason'],
};
