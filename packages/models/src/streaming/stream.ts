// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3

import type { FinishReason, LanguageModelUsage, TextStreamPart, ToolSet } from 'ai';

import { AiError, AiErrorCode } from '../contracts/errors';
import type { ModelsHost } from '../contracts/host';
import type { AiStreamChunk, AiTextPhase, AiUsage, JsonObject } from '../contracts/message';
import type { AiToolCall } from '../contracts/message';
import { normalizeToolName, toJsonObjectRecord } from '../encoding/utils';

interface ToolStreamState {
    nextIndex: number;
    indexesByCallId: Map<string, number>;
    buffersByCallId: Map<string, string>;
    namesByCallId: Map<string, string>;
    providerOptionsByCallId: Map<string, Record<string, JsonObject>>;
    finalToolCallsByCallId: Map<string, AiToolCall>;
    /** 按 reasoning itemId 累积 provider 元数据（itemId / encrypted_content）。 */
    reasoningProviderOptionsById: Map<string, Record<string, JsonObject>>;
}

function createInitialState(): ToolStreamState {
    return {
        nextIndex: 0,
        indexesByCallId: new Map(),
        buffersByCallId: new Map(),
        namesByCallId: new Map(),
        providerOptionsByCallId: new Map(),
        finalToolCallsByCallId: new Map(),
        reasoningProviderOptionsById: new Map(),
    };
}

/** 浅合并两层 providerOptions：外层按 provider key，内层按字段。 */
function mergeProviderOptions(
    target: Record<string, JsonObject> | undefined,
    incoming: Record<string, JsonObject>
): Record<string, JsonObject> {
    const merged: Record<string, JsonObject> = { ...(target ?? {}) };
    for (const [provider, options] of Object.entries(incoming)) {
        merged[provider] = { ...(merged[provider] ?? {}), ...options };
    }
    return merged;
}

function isTextPhase(value: unknown): value is AiTextPhase {
    return value === 'commentary' || value === 'partial_answer' || value === 'final_answer';
}

/**
 * Read the provider-declared text phase without assuming one provider key.
 *
 * OpenAI Responses exposes `phase` on `text-start` and `text-end` provider
 * metadata. Other providers may omit it, so the caller must treat `undefined`
 * as "unknown" instead of guessing from the text itself.
 */
function readTextPhase(providerMetadata: unknown): AiTextPhase | undefined {
    const normalized = toJsonObjectRecord(providerMetadata);
    if (!normalized) {
        return undefined;
    }

    for (const options of Object.values(normalized)) {
        const phase = options.phase;
        if (isTextPhase(phase)) {
            return phase;
        }
    }

    return undefined;
}

function getToolIndex(state: ToolStreamState, callId: string): number {
    const existingIndex = state.indexesByCallId.get(callId);
    if (existingIndex !== undefined) {
        return existingIndex;
    }

    const nextIndex = state.nextIndex;
    state.nextIndex += 1;
    state.indexesByCallId.set(callId, nextIndex);
    return nextIndex;
}

function stringifyToolInput(input: unknown): string {
    if (typeof input === 'string') {
        return input;
    }

    try {
        const serialized = JSON.stringify(input);
        return typeof serialized === 'string' ? serialized : '{}';
    } catch {
        return '{}';
    }
}

function isEmptyStructuredToolInput(input: unknown): boolean {
    if (input === undefined || input === null) {
        return true;
    }

    if (typeof input === 'string') {
        return input.trim().length === 0;
    }

    if (Array.isArray(input)) {
        return input.length === 0;
    }

    return typeof input === 'object' && Object.keys(input).length === 0;
}

function parseBufferedToolInput(buffer: string): unknown | undefined {
    if (!buffer.trim()) {
        return undefined;
    }

    try {
        return JSON.parse(buffer) as unknown;
    } catch {
        return undefined;
    }
}

function buildFallbackToolCall(state: ToolStreamState, callId: string): AiToolCall | null {
    const toolName = normalizeToolName(state.namesByCallId.get(callId));
    if (!toolName) {
        return null;
    }

    const bufferedArguments = state.buffersByCallId.get(callId) ?? '';
    const argumentsBuffer = bufferedArguments.trim() ? bufferedArguments : '{}';
    return {
        id: callId,
        name: toolName,
        arguments: argumentsBuffer,
        providerOptions: state.providerOptionsByCallId.get(callId),
    };
}

function buildToolCallsForFinish(
    state: ToolStreamState,
    reason: FinishReason | undefined
): AiToolCall[] {
    const toolCallsByCallId = new Map(state.finalToolCallsByCallId);
    const shouldBackfillMissingToolCalls = reason === 'tool-calls';

    if (shouldBackfillMissingToolCalls) {
        for (const callId of state.namesByCallId.keys()) {
            if (toolCallsByCallId.has(callId)) {
                continue;
            }

            const fallbackToolCall = buildFallbackToolCall(state, callId);
            if (fallbackToolCall) {
                toolCallsByCallId.set(callId, fallbackToolCall);
            }
        }
    }

    return [...toolCallsByCallId.values()].sort((left, right) => {
        return getToolIndex(state, left.id) - getToolIndex(state, right.id);
    });
}

function mapFinishReason(reason: FinishReason | undefined, hasToolCalls: boolean): string {
    if (hasToolCalls) {
        return 'tool_calls';
    }

    if (reason === 'tool-calls') {
        return 'tool_calls';
    }

    return reason ?? 'stop';
}

/**
 * 把 AI SDK 全量流事件收束成应用现有的增量协议。
 */
export function createAiSdkStreamProcessor(
    options: { modelId?: string; diagnostics?: ModelsHost['diagnostics'] } = {}
) {
    const state = createInitialState();
    let usageReported: boolean | undefined;

    /**
     * 透传 providerMetadata，保留各家 SDK 已经显式暴露的工具调用元数据。
     */
    function captureProviderOptions(
        callId: string,
        providerMetadata: unknown
    ): Record<string, JsonObject> | undefined {
        const normalized = toJsonObjectRecord(providerMetadata);
        if (!normalized) {
            return undefined;
        }

        state.providerOptionsByCallId.set(callId, normalized);
        return normalized;
    }

    /**
     * 累积 reasoning 的 providerMetadata。
     *
     * OpenAI Responses 的 reasoning-start 带 itemId，reasoning-end 才带
     * reasoningEncryptedContent，因此按 itemId 合并整段思考的元数据。
     */
    function captureReasoningProviderOptions(
        eventId: string,
        providerMetadata: unknown
    ): Record<string, JsonObject> | undefined {
        const normalized = toJsonObjectRecord(providerMetadata);
        if (!normalized) {
            return state.reasoningProviderOptionsById.get(eventId);
        }

        const itemId = normalized.openai?.itemId;
        const key = typeof itemId === 'string' && itemId ? itemId : eventId;
        const merged = mergeProviderOptions(
            state.reasoningProviderOptionsById.get(key),
            normalized
        );
        state.reasoningProviderOptionsById.set(key, merged);
        return merged;
    }

    function consumePart<TOOLS extends ToolSet>(part: TextStreamPart<TOOLS>): AiStreamChunk[] {
        if (part.type === 'reasoning-file') throw new AiError(AiErrorCode.UNSUPPORTED_OUTPUT);
        if (part.type === 'file') {
            if (!part.file.mediaType.startsWith('image/'))
                throw new AiError(AiErrorCode.UNSUPPORTED_OUTPUT);
            const eventOptions = toJsonObjectRecord(part.providerMetadata);
            const fileOptions = toJsonObjectRecord(part.file.providerMetadata);
            return [
                {
                    content: '',
                    done: false,
                    media: {
                        id: crypto.randomUUID(),
                        mediaType: part.file.mediaType,
                        data: part.file.uint8Array,
                        providerOptions: eventOptions
                            ? mergeProviderOptions(fileOptions, eventOptions)
                            : fileOptions,
                    },
                },
            ];
        }
        if (part.type === 'finish-step') {
            // Step usage still carries the provider fields; totalUsage discards raw.
            usageReported = (usageReported ?? false) || hasReportedUsage(part.usage);
            return [];
        }
        if (part.type === 'text-start' || part.type === 'text-end') {
            const textPhase = readTextPhase(part.providerMetadata);
            return [
                {
                    content: '',
                    done: false,
                    textState: part.type === 'text-start' ? 'start' : 'end',
                    ...(textPhase ? { textPhase } : {}),
                },
            ];
        }

        if (part.type === 'text-delta') {
            return [{ content: part.text, done: false }];
        }

        if (part.type === 'reasoning-start' || part.type === 'reasoning-end') {
            const reasoningProviderOptions = captureReasoningProviderOptions(
                part.id,
                (part as { providerMetadata?: unknown }).providerMetadata
            );
            options.diagnostics?.({
                kind: 'reasoning-boundary',
                modelId: options.modelId,
                phase: part.type === 'reasoning-start' ? 'start' : 'end',
            });
            return [
                {
                    content: '',
                    done: false,
                    reasoningState: part.type === 'reasoning-start' ? 'start' : 'end',
                    ...(reasoningProviderOptions ? { reasoningProviderOptions } : {}),
                },
            ];
        }

        if (part.type === 'reasoning-delta') {
            const reasoningProviderOptions = captureReasoningProviderOptions(
                part.id,
                (part as { providerMetadata?: unknown }).providerMetadata
            );
            options.diagnostics?.({
                kind: 'reasoning-boundary',
                modelId: options.modelId,
                phase: 'delta',
                length: part.text.length,
            });
            return [
                {
                    content: '',
                    reasoning: part.text,
                    done: false,
                    ...(reasoningProviderOptions ? { reasoningProviderOptions } : {}),
                },
            ];
        }

        if (part.type === 'tool-input-start') {
            const toolName = normalizeToolName(part.toolName);
            if (!toolName) {
                return [];
            }

            const index = getToolIndex(state, part.id);
            state.namesByCallId.set(part.id, toolName);
            state.buffersByCallId.set(part.id, '');
            captureProviderOptions(
                part.id,
                (part as { providerMetadata?: unknown }).providerMetadata
            );

            return [
                {
                    content: '',
                    done: false,
                    toolCallDeltas: [
                        {
                            index,
                            callId: part.id,
                            name: toolName,
                            argumentsBuffer: '',
                            isComplete: false,
                        },
                    ],
                },
            ];
        }

        if (part.type === 'tool-input-delta') {
            const toolName = normalizeToolName(state.namesByCallId.get(part.id));
            if (!toolName) {
                return [];
            }

            const index = getToolIndex(state, part.id);
            const existingBuffer = state.buffersByCallId.get(part.id) ?? '';
            const nextBuffer = `${existingBuffer}${part.delta}`;
            state.buffersByCallId.set(part.id, nextBuffer);

            return [
                {
                    content: '',
                    done: false,
                    toolCallDeltas: [
                        {
                            index,
                            callId: part.id,
                            name: toolName,
                            argumentsDelta: part.delta,
                            argumentsBuffer: nextBuffer,
                            isComplete: false,
                        },
                    ],
                },
            ];
        }

        if (part.type === 'tool-call') {
            const toolName =
                normalizeToolName(part.toolName) ??
                normalizeToolName(state.namesByCallId.get(part.toolCallId));
            if (!toolName) {
                state.indexesByCallId.delete(part.toolCallId);
                state.namesByCallId.delete(part.toolCallId);
                state.buffersByCallId.delete(part.toolCallId);
                state.providerOptionsByCallId.delete(part.toolCallId);
                state.finalToolCallsByCallId.delete(part.toolCallId);
                return [];
            }

            const index = getToolIndex(state, part.toolCallId);
            const bufferedArguments = state.buffersByCallId.get(part.toolCallId) ?? '';
            const parsedBufferedInput = parseBufferedToolInput(bufferedArguments);
            // 某些 provider 会在最终 tool-call 事件里只给一个空对象，
            // 但前面的增量参数其实已经完整流出来了。这里优先信任可解析的
            // 累积 buffer，避免最后一拍的空快照把真实参数覆盖掉。
            const effectiveInput =
                isEmptyStructuredToolInput(part.input) && parsedBufferedInput !== undefined
                    ? parsedBufferedInput
                    : part.input;
            const argumentsBuffer =
                parsedBufferedInput !== undefined && effectiveInput === parsedBufferedInput
                    ? bufferedArguments
                    : stringifyToolInput(effectiveInput);
            const providerOptions =
                captureProviderOptions(
                    part.toolCallId,
                    (part as { providerMetadata?: unknown }).providerMetadata
                ) ?? state.providerOptionsByCallId.get(part.toolCallId);

            state.namesByCallId.set(part.toolCallId, toolName);
            state.buffersByCallId.set(part.toolCallId, argumentsBuffer);
            state.finalToolCallsByCallId.set(part.toolCallId, {
                id: part.toolCallId,
                name: toolName,
                arguments: argumentsBuffer,
                providerOptions,
            });

            return [
                {
                    content: '',
                    done: false,
                    toolCallDeltas: [
                        {
                            index,
                            callId: part.toolCallId,
                            name: toolName,
                            argumentsBuffer,
                            isComplete: true,
                        },
                    ],
                },
            ];
        }

        if (part.type === 'error') {
            const error = part.error instanceof Error ? part.error : new Error(String(part.error));
            throw error;
        }

        return [];
    }

    function buildFinishChunk(
        reason: FinishReason | undefined,
        usage?: LanguageModelUsage
    ): AiStreamChunk {
        const toolCalls = buildToolCallsForFinish(state, reason);

        return {
            content: '',
            done: true,
            finishReason: mapFinishReason(reason, toolCalls.length > 0),
            toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
            usage: normalizeAiUsage(usage),
            usageReported: usageReported ?? hasReportedUsage(usage),
        };
    }

    return {
        consumePart,
        buildFinishChunk,
    };
}

/**
 * 把 AI SDK 的 usage 归一到「新鲜输入」语义。
 *
 * 优先级：
 * 1. `inputTokenDetails.noCacheTokens`（SDK 已按 provider 归一）
 * 2. `inputTokens - cacheRead - cacheWrite`（反推，钳到 0）
 *
 * 反推为负的原因：部分 openai-compatible 中转把 `prompt_tokens` 当新鲜输入报，
 * 此时 `inputTokens` 已经不含缓存，再减就变负。
 */
export function normalizeAiUsage(usage: LanguageModelUsage | undefined): AiUsage | undefined {
    if (!usage) {
        return undefined;
    }

    const cacheReadTokens = usage.inputTokenDetails?.cacheReadTokens ?? 0;
    const cacheWriteTokens = usage.inputTokenDetails?.cacheWriteTokens ?? 0;
    const rawInput = usage.inputTokens ?? 0;

    const inputTokens = Math.max(
        0,
        usage.inputTokenDetails?.noCacheTokens ?? rawInput - cacheReadTokens - cacheWriteTokens
    );

    return {
        inputTokens,
        outputTokens: usage.outputTokens ?? 0,
        cacheReadTokens,
        cacheWriteTokens,
        reasoningTokens: usage.outputTokenDetails?.reasoningTokens ?? 0,
        servedModel: extractServedModel(usage.raw),
        // 部分供应商（例如中转聚合）不返回 raw，这里统一成 undefined，避免 null 穿过类型
        raw: (usage.raw ?? undefined) as JsonObject | undefined,
    };
}

/**
 * 判断供应商是否真的返回了 usage。
 *
 * 只看 `normalizeAiUsage` 实际映射的 token 字段是否出现过数字：显式零是
 * 合法报告，全 undefined（含 `{}`）则没有任何用量证据。`totalTokens` 单独出现
 * 时无法归一到 `AiUsage`，因此不算可用的报告，避免伪造 observed 0。
 */
function hasReportedUsage(usage: LanguageModelUsage | undefined): boolean {
    if (!usage) {
        return false;
    }

    if (usage.raw !== undefined && usage.raw !== null) {
        const raw = usage.raw;
        const details = (value: unknown): Record<string, unknown> =>
            value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
        return [
            raw.prompt_tokens,
            raw.completion_tokens,
            raw.input_tokens,
            raw.output_tokens,
            raw.cache_read_input_tokens,
            raw.cache_creation_input_tokens,
            raw.prompt_cache_hit_tokens,
            raw.promptTokenCount,
            raw.candidatesTokenCount,
            raw.cachedContentTokenCount,
            raw.thoughtsTokenCount,
            details(raw.prompt_tokens_details).cached_tokens,
            details(raw.prompt_tokens_details).cache_creation_input_tokens,
            details(raw.input_tokens_details).cached_tokens,
            details(raw.completion_tokens_details).reasoning_tokens,
            details(raw.output_tokens_details).reasoning_tokens,
            details(raw.output_tokens_details).thinking_tokens,
        ].some((value) => typeof value === 'number' && Number.isFinite(value));
    }

    return [
        usage.inputTokens,
        usage.outputTokens,
        usage.inputTokenDetails?.noCacheTokens,
        usage.inputTokenDetails?.cacheReadTokens,
        usage.inputTokenDetails?.cacheWriteTokens,
        usage.outputTokenDetails?.reasoningTokens,
    ].some((value) => typeof value === 'number' && Number.isFinite(value));
}

/** 从供应商原始 usage 里尝试取「实际服务的模型名」。 */
function extractServedModel(raw: unknown): string | undefined {
    if (!raw || typeof raw !== 'object') {
        return undefined;
    }
    for (const key of ['model', 'model_name', 'modelId', 'model_id']) {
        const value = (raw as Record<string, unknown>)[key];
        if (typeof value === 'string' && value.length > 0) {
            return value;
        }
    }
    return undefined;
}
