// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3

import { type DatabaseExecutor, db } from '@database';
import { type AnyColumn, type SQL, sql } from '@database/expressions';
import {
    appendMessagePart,
    appendSessionTurnInputSnapshot,
    createAttachmentRecord,
    createMessage,
    createMessageAttachment,
    createMessageParts,
    createSession,
    createSessionTurn,
    createSessionTurnAttempt,
    deletePendingMessage,
    findAttachmentByHash,
    findLatestContextCompaction,
    findToolCallPartByCallId,
    refreshSessionMetadata,
    setToolCallPartOutput,
    syncOutputParts,
    updateMessage,
    updateSession,
    updateSessionTurn,
    updateSessionTurnAttempt,
    updateSessionTurnAttemptUsage,
    updateSessionTurnUsage,
} from '@database/queries';
import { insertPreparedLlmCallParts } from '@database/queries/llmCallParts';
import { findMessagePartById } from '@database/queries/messageParts';
import { findContextMessageRow, findContextMessageRows } from '@database/queries/messages';
import { getToolCallName, readToolCallData } from '@database/queries/toolParts';
import type { MessageRole, TurnStatus } from '@database/schema';
import { sessionTurnAttempts } from '@database/schema';
import type { AttachmentEntity, MessagePartCreateData } from '@database/types';
import type {
    SessionTurnAttemptEntity,
    SessionTurnEntity,
    SessionTurnUpdateData,
    SessionTurnUsagePatch,
} from '@database/types';
import { AgentError } from '@touchai/agent-core/contracts';
import type { AiToolCall } from '@touchai/models/contracts';
import type { ModelSpeedMode } from '@touchai/models/contracts';

import type { ToolPermissionMode } from '@/config/permissions';
import { parseDbDateTimestamp, toDbTimestamp } from '@/utils/date';
import { canonicalJson } from '@/utils/json';
import type { PromptBreakdownJson } from '@/utils/promptBreakdown';

import { type PersistenceCheckpoint, serializeCheckpointBoundary } from '../contracts/checkpoint';
import {
    type ContextMessageSource,
    contextMessageSource,
    type ContextSummary,
    type ContextSummaryRecord,
    type ContextSummarySource,
    readContextSummary,
} from '../contracts/context';
import type { AttachmentReference as AttachmentIndex } from '../contracts/history';
import type {
    AttachmentRecordWriter,
    CheckpointMessage,
    PersistedOutputPart,
    PersistenceCall as AiCallRecord,
    PersistenceProjectorHost,
} from '../contracts/persistence';
import { normalizeOutputParts } from '../contracts/persistence';
import type { DeliveredPendingUserMessage, TaskExecutionMode } from '../contracts/task';
import { createPromptInputSnapshot } from '../prompt/serialization';

/**
 * 封装轮次尝试状态，确保实体对象与开始时间戳保持一致。
 */
class AttemptState {
    constructor(
        public readonly entity: SessionTurnAttemptEntity,
        public readonly startedAtMs: number
    ) {}

    getDurationMs(): number {
        return Math.max(0, Date.now() - this.startedAtMs);
    }
}

interface PersistenceProjectorModel {
    id: number;
    model_id: string;
    provider_id: number;
    name?: string;
    provider_name?: string;
}

interface PersistedPendingMessage {
    source: ContextMessageSource;
    timestamp: number;
}

export interface PersistenceProjectorOptions {
    prompt: string;
    attachments?: AttachmentIndex[];
    pendingMessageId?: string;
    permissionMode?: ToolPermissionMode;
    speedMode?: ModelSpeedMode;
    model: PersistenceProjectorModel;
    sessionId?: number | null;
    taskId: string;
    executionMode: TaskExecutionMode;
    promptSnapshotJson: string;
    deliveryManifestJson?: string;
    host: PersistenceProjectorHost;
    maxRetries: number;
    buildSessionTitle: (prompt: string) => string;
}

interface CompleteTurnOptions {
    durationMs: number;
    tokensUsed?: number | null;
    outputParts: PersistedOutputPart[];
    /** 本回合全部 LLM 调用记录（含每次调用的用量与耗时） */
    calls?: AiCallRecord[];
    ttftMs?: number | null;
    firstTextMs?: number | null;
    toolArgumentErrors?: number;
    modelSwitchCount?: number;
    hitModelSwitchCeiling?: boolean;
}

/** 失败/取消时的用量写入参数 */
interface TerminalUsageOptions {
    durationMs?: number;
    calls?: AiCallRecord[];
    ttftMs?: number | null;
    firstTextMs?: number | null;
    toolArgumentErrors?: number;
    modelSwitchCount?: number;
    hitModelSwitchCeiling?: boolean;
    errorCode?: string | null;
    retryScope?: string | null;
}

/**
 * 负责 AI 轮次相关记录持久化：会话、消息、轮次与轮次尝试记录。
 *
 * 采用分阶段记录：
 * - 开始：写入用户消息，并创建流式处理中状态的轮次与首个尝试记录
 * - 完成：写入助手消息，并更新当前尝试与轮次状态
 * - 失败/取消：更新当前尝试与轮次状态
 * - 重试：结束当前失败尝试，并创建下一次尝试
 */

/**
 * 比较两次边界写入的 parts 草稿是否完全一致。
 *
 * 字符串按值比较且不复制内容，用于跳过重复边界：内容未变时
 * 既不需要重新查询/写入 parts，也不需要重算会话摘要。
 */
function areSamePartDrafts(
    previous: readonly MessagePartCreateData[],
    next: readonly MessagePartCreateData[]
): boolean {
    if (previous.length !== next.length) {
        return false;
    }

    return previous.every((draft, index) => {
        const other = next[index]!;
        return (
            draft.type === other.type &&
            draft.content === other.content &&
            (draft.data ?? '{}') === (other.data ?? '{}') &&
            (draft.started_at ?? null) === (other.started_at ?? null) &&
            (draft.ended_at ?? null) === (other.ended_at ?? null) &&
            draft.sort_order === other.sort_order
        );
    });
}

export class PersistenceProjector {
    private readonly prompt: string;
    private readonly attachments: AttachmentIndex[];
    private readonly pendingMessageId: string | null;
    private readonly permissionMode: ToolPermissionMode;
    private readonly speedMode: ModelSpeedMode;
    private readonly model: PersistenceProjectorModel;
    private readonly taskId: string;
    private readonly executionMode: TaskExecutionMode;
    private readonly promptSnapshotJson: string;
    private deliveryManifestJson: string;
    private readonly host: PersistenceProjectorHost;
    private readonly maxRetries: number;
    private readonly buildSessionTitle: (prompt: string) => string;

    private sessionId: number | null;
    private sessionCreationPromise: Promise<number> | null;

    private userMessageId: number | null;
    private assistantMessageId: number | null;
    private pendingOutputMessageId: number | null = null;
    private pendingOutputOffset = 0;
    private turn: SessionTurnEntity | null;
    private turnStartedAtMs: number | null;
    private attemptState: AttemptState | null;
    private startBarrier: Promise<void> | null = null;
    private promptContextSource: ContextMessageSource | undefined;
    // 复用同一消息时，记录上一次已写入的 parts，跳过未变化的边界写入。
    private readonly lastPartDrafts = new Map<number, MessagePartCreateData[]>();
    /**
     * 单调递增的 attempt 归属代次。
     *
     * 在每次权威 attempt 边界（`recordTurnStart` / `beginNextAttempt`）推进。
     * 有界进度写入携带创建时的代次，落库前校验：一次迟到的、属于旧 attempt 的
     * 进度快照不会写进新的 attempt。
     */
    private attemptGeneration = 0;
    /** 当前 attempt 内已接受的最大进度 step，用于拒绝旧 step 的迟到写入。 */
    private lastProgressStep = -1;

    constructor(options: PersistenceProjectorOptions) {
        this.prompt = options.prompt;
        this.attachments = options.attachments ?? [];
        this.pendingMessageId = options.pendingMessageId ?? null;
        this.permissionMode = options.permissionMode ?? 'ask';
        this.speedMode = options.speedMode ?? 'standard';
        this.model = {
            id: options.model.id,
            model_id: options.model.model_id,
            provider_id: options.model.provider_id,
            name: options.model.name,
            provider_name: options.model.provider_name,
        };
        this.taskId = options.taskId;
        this.executionMode = options.executionMode;
        this.promptSnapshotJson = options.promptSnapshotJson;
        const host = options.host;
        this.host = Object.freeze({
            prepareAttachments: host.prepareAttachments.bind(host),
            persistAttachment: host.persistAttachment.bind(host),
            emptyManifest: host.emptyManifest.bind(host),
            appendManifest: host.appendManifest.bind(host),
            promptBreakdown: host.promptBreakdown.bind(host),
            resolveUsage: host.resolveUsage.bind(host),
            diagnostics: Object.freeze({
                error: host.diagnostics.error.bind(host.diagnostics),
                warn: host.diagnostics.warn.bind(host.diagnostics),
            }),
        });
        this.deliveryManifestJson = options.deliveryManifestJson ?? this.host.emptyManifest();
        this.maxRetries = options.maxRetries;
        this.buildSessionTitle = options.buildSessionTitle;

        this.sessionId = options.sessionId ?? null;
        this.sessionCreationPromise = null;
        this.userMessageId = null;
        this.assistantMessageId = null;
        this.turn = null;
        this.turnStartedAtMs = null;
        this.attemptState = null;
    }

    /** 当前 attempt 归属代次；进度写入用它校验自己仍属于当前 attempt。 */
    getAttemptGeneration(): number {
        return this.attemptGeneration;
    }

    /**
     * 记录轮次开始阶段：先记录用户消息，再创建流式处理中状态的轮次与首次尝试记录。
     */
    async recordTurnStart(initialCheckpoint: PersistenceCheckpoint): Promise<void> {
        if (!this.attemptState) {
            const barrier = (this.startBarrier ??= this.writeTurnStart(initialCheckpoint));
            try {
                await barrier;
            } finally {
                if (this.startBarrier === barrier) this.startBarrier = null;
            }
        }
        const index = initialCheckpoint.messages.length - 1;
        const current = initialCheckpoint.messages[index];
        if (current?.role === 'user' && this.promptContextSource) {
            initialCheckpoint.messages[index] = {
                ...current,
                contextSource: this.promptContextSource,
            };
        }
    }

    private async writeTurnStart(initialCheckpoint: PersistenceCheckpoint): Promise<void> {
        // Catalog reads and attachment I/O must not hold the SQLite write lock.
        const [breakdown] = await Promise.all([
            this.buildPromptBreakdownSnapshot(),
            !this.userMessageId && this.attachments.length > 0
                ? this.host.prepareAttachments(this.attachments)
                : undefined,
        ]);

        const result = await db.transaction(async (tx) => {
            await this.syncSessionIdentity(tx);

            const persistedAttachments =
                this.userMessageId || this.attachments.length === 0
                    ? []
                    : await Promise.all(
                          this.attachments.map((attachment) =>
                              this.persistAttachment(attachment, tx)
                          )
                      );

            const sessionId = await this.ensureSessionId(tx);
            const userMessageId =
                this.userMessageId ??
                (await this.persistMessage({
                    role: 'user',
                    content: this.prompt,
                    attachments: persistedAttachments,
                    attachmentSources: this.attachments,
                    database: tx,
                    sessionId,
                }));
            if (this.pendingMessageId) {
                await deletePendingMessage(this.pendingMessageId, tx);
            }
            const turn = await this.ensureTurnRecord(
                tx,
                sessionId,
                userMessageId,
                breakdown ? JSON.stringify(breakdown) : undefined
            );
            const attemptState = await this.ensureAttemptRecord(1, initialCheckpoint, tx, turn.id);

            const source = await contextMessageSource(
                (await findContextMessageRow(sessionId, userMessageId, tx))!
            );
            return { sessionId, userMessageId, turn, attemptState, source };
        });

        this.sessionId = result.sessionId;
        this.userMessageId = result.userMessageId;
        this.turn = result.turn;
        this.attemptState = result.attemptState;
        this.promptContextSource = result.source;
        this.attemptGeneration += 1;
        this.lastProgressStep = -1;
    }

    /**
     * 计算本次回合的 prompt 分片统计。
     *
     * 工具定义从库里的 schema 算（而非从发出去的请求体），
     * 因为请求体可能因模型能力而裁剪，而这里统计的是「工具箱本身有多大」。
     * 失败不影响对话主流程，只跳过本次统计。
     */
    private async buildPromptBreakdownSnapshot(): Promise<PromptBreakdownJson | null> {
        try {
            return await this.host.promptBreakdown();
        } catch (error) {
            this.host.diagnostics.warn(
                '[PersistenceProjector] Failed to build prompt breakdown:',
                error
            );
            return null;
        }
    }

    /**
     * 当前轮次成功阶段：记录助手回复并更新状态。
     */
    async markCompleted(options: CompleteTurnOptions): Promise<void> {
        try {
            const result = await this.persistOutputTransaction(async (tx, pendingPartDrafts) => {
                const assistantMessageId =
                    (options.outputParts.length || this.pendingOutputMessageId !== null) &&
                    !this.assistantMessageId
                        ? await this.persistMessage({
                              role: 'assistant',
                              outputParts: options.outputParts,
                              database: tx,
                              pendingPartDrafts,
                          })
                        : (this.assistantMessageId ?? this.pendingOutputMessageId);

                // 用量先落库：消息可能不存在（无可见输出），此时只写聚合列。
                const usagePatch = await this.persistUsage({
                    messageId: assistantMessageId,
                    calls: options.calls,
                    ttftMs: options.ttftMs,
                    firstTextMs: options.firstTextMs,
                    toolArgumentErrors: options.toolArgumentErrors,
                    modelSwitchCount: options.modelSwitchCount,
                    hitModelSwitchCeiling: options.hitModelSwitchCeiling,
                    database: tx,
                });

                const attemptState = await this.finishCurrentAttempt('completed', null, tx);
                const turn = await this.patchTurn(
                    {
                        status: 'completed',
                        error_message: null,
                        response_message_id: assistantMessageId,
                        tokens_used: options.tokensUsed ?? null,
                        duration_ms: options.durationMs,
                    },
                    tx,
                    usagePatch
                );

                return { assistantMessageId, attemptState, turn };
            });

            this.assistantMessageId = result.assistantMessageId;
            this.attemptState = result.attemptState;
            this.turn = result.turn;
        } catch (error) {
            this.host.diagnostics.error(
                '[PersistenceProjector] Failed to mark turn as completed:',
                error
            );
            throw error;
        }
    }

    /**
     * 当前轮次失败阶段：更新最终失败状态和错误信息。
     */
    async markFailed(
        errorMessage: string,
        outputParts?: PersistedOutputPart[],
        usage?: TerminalUsageOptions
    ): Promise<void> {
        try {
            const result = await this.persistOutputTransaction(async (tx, pendingPartDrafts) => {
                const assistantMessageId =
                    outputParts !== undefined &&
                    (outputParts.length || this.pendingOutputMessageId !== null) &&
                    !this.assistantMessageId
                        ? await this.persistMessage({
                              role: 'assistant',
                              outputParts,
                              database: tx,
                              pendingPartDrafts,
                          })
                        : (this.assistantMessageId ?? this.pendingOutputMessageId);

                const usagePatch = await this.persistUsage({
                    messageId: assistantMessageId,
                    calls: usage?.calls,
                    ttftMs: usage?.ttftMs,
                    firstTextMs: usage?.firstTextMs,
                    toolArgumentErrors: usage?.toolArgumentErrors,
                    modelSwitchCount: usage?.modelSwitchCount,
                    hitModelSwitchCeiling: usage?.hitModelSwitchCeiling,
                    errorCode: usage?.errorCode,
                    retryScope: usage?.retryScope,
                    database: tx,
                });

                const attemptState = await this.finishCurrentAttempt('failed', errorMessage, tx);
                const turn = await this.patchTurn(
                    {
                        status: 'failed',
                        error_message: errorMessage,
                        response_message_id: assistantMessageId,
                        duration_ms: usage?.durationMs ?? this.getTurnDurationMs(),
                    },
                    tx,
                    usagePatch
                );

                return { assistantMessageId, attemptState, turn };
            });

            this.assistantMessageId = result.assistantMessageId;
            this.attemptState = result.attemptState;
            this.turn = result.turn;
        } catch (error) {
            this.host.diagnostics.error(
                '[PersistenceProjector] Failed to mark turn as failed:',
                error
            );
            throw error;
        }
    }

    /**
     * 当前轮次取消阶段：更新取消状态。
     */
    async markCancelled(
        outputParts?: PersistedOutputPart[],
        usage?: TerminalUsageOptions
    ): Promise<void> {
        try {
            const result = await this.persistOutputTransaction(async (tx, pendingPartDrafts) => {
                const assistantMessageId =
                    outputParts !== undefined &&
                    (outputParts.length || this.pendingOutputMessageId !== null) &&
                    !this.assistantMessageId
                        ? await this.persistMessage({
                              role: 'assistant',
                              outputParts,
                              database: tx,
                              pendingPartDrafts,
                          })
                        : (this.assistantMessageId ?? this.pendingOutputMessageId);

                const usagePatch = await this.persistUsage({
                    messageId: assistantMessageId,
                    calls: usage?.calls,
                    ttftMs: usage?.ttftMs,
                    firstTextMs: usage?.firstTextMs,
                    toolArgumentErrors: usage?.toolArgumentErrors,
                    modelSwitchCount: usage?.modelSwitchCount,
                    hitModelSwitchCeiling: usage?.hitModelSwitchCeiling,
                    errorCode: usage?.errorCode,
                    retryScope: usage?.retryScope,
                    database: tx,
                });

                const attemptState = await this.finishCurrentAttempt(
                    'cancelled',
                    'Cancelled by user',
                    tx
                );
                const turn = await this.patchTurn(
                    {
                        status: 'cancelled',
                        error_message: 'Cancelled by user',
                        response_message_id: assistantMessageId,
                        duration_ms: usage?.durationMs ?? this.getTurnDurationMs(),
                    },
                    tx,
                    usagePatch
                );

                return { assistantMessageId, attemptState, turn };
            });

            this.assistantMessageId = result.assistantMessageId;
            this.attemptState = result.attemptState;
            this.turn = result.turn;
        } catch (error) {
            this.host.diagnostics.error(
                '[PersistenceProjector] Failed to mark turn as cancelled:',
                error
            );
            throw error;
        }
    }

    /**
     * 当前尝试可重试时，先标记失败，再创建下一次尝试。
     *
     * 失败尝试已经消耗的 token 与成本必须落库（否则重试开销全部丢失），
     * 因此 `usage` 参数把本次失败的调用记录写进对应 attempt。
     */
    async beginNextAttempt(
        errorMessage: string,
        checkpoint: PersistenceCheckpoint,
        usage?: Pick<
            TerminalUsageOptions,
            | 'calls'
            | 'ttftMs'
            | 'firstTextMs'
            | 'toolArgumentErrors'
            | 'modelSwitchCount'
            | 'hitModelSwitchCeiling'
        >
    ): Promise<void> {
        try {
            const emptyDeliveryManifest = this.host.emptyManifest();
            const result = await db.transaction(async (tx) => {
                // 先把失败尝试的用量写入当前 attempt（此时 attemptState 仍是旧的）
                if (usage?.calls?.length) {
                    const resolved = await this.host.resolveUsage(
                        usage.calls,
                        this.turn?.id ?? null
                    );
                    const failedUsage = resolved.usage;
                    await updateSessionTurnAttemptUsage({
                        id: this.attemptState!.entity.id,
                        usagePatch: {
                            input_tokens: failedUsage.inputTokens,
                            output_tokens: failedUsage.outputTokens,
                            cache_read_tokens: failedUsage.cacheReadTokens,
                            cache_write_tokens: failedUsage.cacheWriteTokens,
                            reasoning_tokens: failedUsage.reasoningTokens,
                            total_cost_micros: resolved.costMicros,
                            unpriced_calls: resolved.unpricedCalls,
                            ttft_ms: usage.ttftMs ?? null,
                            llm_call_count: resolved.parts.length,
                        },
                        database: tx,
                    });
                }

                await this.finishCurrentAttempt('failed', errorMessage, tx);

                const nextAttemptIndex = (this.attemptState?.entity.attempt_index ?? 0) + 1;
                const startedAt = Date.now();
                const startedAtText = toDbTimestamp(new Date(startedAt));
                const nextAttempt = await createSessionTurnAttempt(
                    {
                        turn_id: this.getTurnId(),
                        attempt_index: nextAttemptIndex,
                        max_retries: this.maxRetries,
                        status: 'streaming',
                        checkpoint_json: serializeCheckpointBoundary(checkpoint),
                        delivery_manifest_json: emptyDeliveryManifest,
                        started_at: startedAtText,
                        created_at: startedAtText,
                        updated_at: startedAtText,
                    },
                    tx
                );

                const attemptState = new AttemptState(nextAttempt, startedAt);
                let turn = this.turn;
                if (this.turn?.status !== 'streaming' || this.turn?.error_message !== null) {
                    turn = await this.patchTurn(
                        {
                            status: 'streaming',
                            error_message: null,
                        },
                        tx
                    );
                }

                // 重试后 turn 级用量同步刷新（包含刚写入的失败尝试）
                if (turn) {
                    await updateSessionTurnUsage({
                        id: turn.id,
                        usagePatch: {
                            ...this.buildTurnUsageSumPatch(turn.id),
                            model_switch_count: usage?.modelSwitchCount ?? 0,
                            tool_argument_error_count: usage?.toolArgumentErrors ?? 0,
                            hit_iteration_ceiling: usage?.hitModelSwitchCeiling ? 1 : 0,
                        },
                        database: tx,
                    });
                }

                return { attemptState, turn };
            });

            this.deliveryManifestJson = emptyDeliveryManifest;
            this.attemptState = result.attemptState;
            this.turn = result.turn;
            this.attemptGeneration += 1;
            this.lastProgressStep = -1;
        } catch (error) {
            this.host.diagnostics.error(
                '[PersistenceProjector] Failed to begin next attempt:',
                error
            );
            throw error;
        }
    }

    /**
     * turn 级用量聚合补丁：从 attempts 汇总，避免多处写入产生偏差。
     * 与 `refreshSessionMetadata` 同模式（单条带子查询的 UPDATE）。
     */
    private buildTurnUsageSumPatch(turnId: number): SessionTurnUsagePatch {
        const sumAttempts = (column: AnyColumn | SQL) =>
            sql`(SELECT coalesce(sum(${column}), 0) FROM ${sessionTurnAttempts} WHERE ${sessionTurnAttempts.turn_id} = ${turnId})`;

        return {
            input_tokens: sumAttempts(sessionTurnAttempts.input_tokens),
            output_tokens: sumAttempts(sessionTurnAttempts.output_tokens),
            cache_read_tokens: sumAttempts(sessionTurnAttempts.cache_read_tokens),
            cache_write_tokens: sumAttempts(sessionTurnAttempts.cache_write_tokens),
            reasoning_tokens: sumAttempts(sessionTurnAttempts.reasoning_tokens),
            total_cost_micros: sumAttempts(sessionTurnAttempts.total_cost_micros),
            unpriced_calls: sumAttempts(sessionTurnAttempts.unpriced_calls),
            llm_call_count: sumAttempts(sessionTurnAttempts.llm_call_count),
            // 首字取第一次有值的尝试（attempt_index 最小）
            ttft_ms: sql`(SELECT ${sessionTurnAttempts.ttft_ms} FROM ${sessionTurnAttempts} WHERE ${sessionTurnAttempts.turn_id} = ${turnId} AND ${sessionTurnAttempts.ttft_ms} IS NOT NULL ORDER BY ${sessionTurnAttempts.attempt_index} LIMIT 1)`,
        };
    }

    /**
     * 写入一次 attempt 的用量。
     *
     * 职责：
     * 1. 为每次 LLM 调用插入一个 `type='llm_call'` 的片段（挂到该回合的响应消息）
     * 2. 把汇总写入 `session_turn_attempts` 的聚合列
     *
     * `messageId` 为 null 时（无可见输出）只写聚合列，不丢数据。
     * 返回 turn 级聚合列的 SQL 补丁。
     */
    private async persistUsage({
        messageId,
        calls,
        ttftMs,
        firstTextMs,
        toolArgumentErrors,
        modelSwitchCount,
        hitModelSwitchCeiling,
        errorCode,
        retryScope,
        database,
    }: {
        messageId: number | null;
        calls?: AiCallRecord[];
        ttftMs?: number | null;
        firstTextMs?: number | null;
        toolArgumentErrors?: number;
        modelSwitchCount?: number;
        hitModelSwitchCeiling?: boolean;
        errorCode?: string | null;
        retryScope?: string | null;
        database: DatabaseExecutor;
    }): Promise<SessionTurnUsagePatch> {
        // 无调用记录时没有任何用量可写，直接返回空补丁。
        // 这同时避免了无意义的数据库往返，也让不关心用量的调用路径保持原样。
        if (!calls?.length) {
            return {};
        }

        const turnId = this.turn?.id ?? 0;
        const resolved = await this.host.resolveUsage(calls, turnId === 0 ? null : turnId);
        const usage = resolved.usage;
        const unpriced = resolved.unpricedCalls;
        const toolCallCount = (calls ?? []).reduce((sum, call) => sum + call.toolCallsInStep, 0);

        // 1. 明细片段
        if (messageId !== null && resolved.parts.length > 0) {
            await insertPreparedLlmCallParts(messageId, resolved.parts, database);
        }

        // 2. attempt 级聚合
        if (this.attemptState) {
            await updateSessionTurnAttemptUsage({
                id: this.attemptState.entity.id,
                usagePatch: {
                    input_tokens: usage.inputTokens,
                    output_tokens: usage.outputTokens,
                    cache_read_tokens: usage.cacheReadTokens,
                    cache_write_tokens: usage.cacheWriteTokens,
                    reasoning_tokens: usage.reasoningTokens,
                    total_cost_micros: resolved.costMicros,
                    unpriced_calls: unpriced,
                    ttft_ms: ttftMs ?? null,
                    llm_call_count: resolved.parts.length,
                },
                database,
            });
        }

        // 3. turn 级聚合列 + 行为信号
        return {
            ...this.buildTurnUsageSumPatch(turnId),
            first_text_ms: firstTextMs ?? null,
            tool_call_count: toolCallCount,
            tool_argument_error_count: toolArgumentErrors ?? 0,
            model_switch_count: modelSwitchCount ?? 0,
            hit_iteration_ceiling: hitModelSwitchCeiling ? 1 : 0,
            error_code: errorCode ?? null,
            retry_scope: retryScope ?? null,
        };
    }

    /**
     * 获取当前轮次记录（可能为空）。
     */
    getTurn(): SessionTurnEntity | null {
        return this.turn;
    }

    /**
     * 获取当前会话 ID（可能为空）。
     */
    getSessionId(): number | null {
        return this.sessionId;
    }

    async syncDeliveryManifestRequest(requestJson: string): Promise<void> {
        const deliveryManifestJson = this.host.appendManifest(
            this.deliveryManifestJson,
            requestJson
        );

        if (!this.attemptState) {
            this.deliveryManifestJson = deliveryManifestJson;
            return;
        }

        await updateSessionTurnAttempt({
            id: this.attemptState.entity.id,
            attemptPatch: { delivery_manifest_json: deliveryManifestJson },
        });

        this.attemptState = new AttemptState(
            {
                ...this.attemptState.entity,
                delivery_manifest_json: deliveryManifestJson,
            },
            this.attemptState.startedAtMs
        );
        this.deliveryManifestJson = deliveryManifestJson;
    }

    async persistAssistantMessage(
        outputParts: PersistedOutputPart[]
    ): Promise<ContextMessageSource> {
        const result = await this.persistOutputTransaction(async (tx, pendingPartDrafts) => {
            const messageId = await this.persistMessage({
                role: 'assistant',
                outputParts,
                database: tx,
                pendingPartDrafts,
            });
            const row = (await findContextMessageRow(
                await this.ensureSessionId(tx),
                messageId,
                tx
            ))!;
            return { messageId, source: await contextMessageSource(row) };
        });
        this.pendingOutputMessageId = result.messageId;
        return result.source;
    }

    /**
     * 持久化工具调用消息。
     */
    async persistToolCallMessage(outputParts: PersistedOutputPart[]): Promise<number> {
        const messageId = await this.persistOutputTransaction((tx, pendingPartDrafts) =>
            this.persistMessage({ role: 'tool_call', outputParts, database: tx, pendingPartDrafts })
        );
        this.closeOutputBoundary();
        return messageId;
    }

    /**
     * End the current assistant output row before the next model request.
     *
     * Steering interrupts an answer without completing it. Closing the
     * boundary independently of user-message persistence ensures the next
     * output creates a new assistant row instead of replacing the interrupted
     * one through `persistOutputProgress`.
     */
    closeOutputBoundary(): void {
        this.pendingOutputMessageId = null;
        this.pendingOutputOffset = 0;
        this.assistantMessageId = null;
    }

    async discardPendingUserMessage(pendingMessageId: string): Promise<void> {
        await deletePendingMessage(pendingMessageId);
    }

    async persistInjectedUserMessages(
        messages: readonly DeliveredPendingUserMessage[],
        canCommit: () => boolean = () => true
    ): Promise<Map<string, PersistedPendingMessage> | null> {
        const attachments = messages.flatMap((message) => message.attachments);
        await this.host.prepareAttachments(attachments);
        if (!canCommit()) return null;

        const result = await db.transaction(async (tx) => {
            // Admission may wait behind another write after preparation finishes.
            if (!canCommit()) return null;
            const sessionId = await this.ensureSessionId(tx);
            const sources = new Map<string, PersistedPendingMessage>();
            let turn = this.turn;
            for (const message of messages) {
                const persistedAttachments = await Promise.all(
                    message.attachments.map((attachment) => this.persistAttachment(attachment, tx))
                );
                const messageId = await this.persistMessage({
                    role: 'user',
                    content: message.prompt,
                    attachments: persistedAttachments,
                    attachmentSources: message.attachments,
                    database: tx,
                    sessionId,
                });
                const inputSnapshot = createPromptInputSnapshot(message.inputSnapshot);
                if (inputSnapshot) {
                    turn = await appendSessionTurnInputSnapshot({
                        id: this.getTurnId(),
                        messageId,
                        inputSnapshotJson: JSON.stringify(inputSnapshot),
                        database: tx,
                    });
                }
                await deletePendingMessage(message.id, tx);
                const row = await findContextMessageRow(sessionId, messageId, tx);
                if (row) {
                    const timestamp = parseDbDateTimestamp(row.created_at);
                    sources.set(message.id, {
                        source: await contextMessageSource(row),
                        timestamp,
                    });
                }
            }
            return { sessionId, turn, sources };
        });

        if (!result) return null;
        this.sessionId = result.sessionId;
        this.turn = result.turn;
        this.closeOutputBoundary();
        return result.sources;
    }

    async getContextMessageSource(
        messageId: number,
        expected: {
            outputParts: PersistedOutputPart[];
            results: {
                toolCall: AiToolCall;
                input?: string;
                result: string;
                isError: boolean;
                attachments?: AttachmentIndex[];
            }[];
        }
    ): Promise<ContextMessageSource | undefined> {
        if (this.sessionId === null) return undefined;
        const row = await findContextMessageRow(this.sessionId, messageId);
        if (!row || row.role !== 'tool_call') return undefined;
        const output = row.parts.filter(
            (part) =>
                part.type === 'text' ||
                part.type === 'reasoning' ||
                (part.type === 'attachment' && !JSON.parse(part.data).toolCallId)
        );
        const drafts = normalizeOutputParts(expected.outputParts);
        if (
            output.length !== drafts.length ||
            output.some((part, index) => {
                const draft = drafts[index]!;
                if (draft.type === 'attachment')
                    return (
                        part.type !== 'attachment' ||
                        canonicalJson(JSON.parse(part.data)) !==
                            canonicalJson({
                                attachmentId: draft.attachmentId,
                                originPath: draft.originPath,
                            })
                    );
                return (
                    part.type !== draft.type ||
                    part.content !== draft.content ||
                    canonicalJson(JSON.parse(part.data)) !==
                        canonicalJson(
                            draft.type === 'reasoning' ? (draft.providerOptions ?? {}) : {}
                        )
                );
            })
        )
            return undefined;
        const calls = row.parts.filter((part) => part.type === 'tool_call').map(readToolCallData);
        if (
            calls.length !== expected.results.length ||
            expected.results.some((result) => {
                const saved = calls.find((call) => call.toolCallId === result.toolCall.id);
                return (
                    !saved ||
                    getToolCallName(saved) !== result.toolCall.name ||
                    saved.input !== result.input ||
                    saved.output !== result.result ||
                    ['error', 'timeout', 'rejected', 'cancelled'].includes(saved.status ?? '') !==
                        result.isError
                );
            })
        )
            return undefined;
        const attachments = expected.results.flatMap((result) =>
            (result.attachments ?? []).map((attachment) => ({
                id: attachment.attachmentId,
                callId: result.toolCall.id,
            }))
        );
        if (
            row.attachments.filter((a) => a.tool_call_id).length !== attachments.length ||
            attachments.some(
                (attachment) =>
                    !row.attachments.some(
                        (saved) =>
                            saved.id === attachment.id && saved.tool_call_id === attachment.callId
                    )
            )
        )
            return undefined;
        return contextMessageSource(row);
    }

    /** A concurrent import must stop the next model step from using an invalidated summary. */
    async validateContextSummary(message: CheckpointMessage): Promise<void> {
        if (!message.contextSummary) return;
        const part =
            message.contextSummaryPartId === undefined
                ? undefined
                : await findMessagePartById(message.contextSummaryPartId);
        const saved = part ? readContextSummary(part) : undefined;
        if (
            !saved ||
            saved.invalidatedAt !== undefined ||
            canonicalJson(saved) !== canonicalJson(message.contextSummary)
        ) {
            throw new AgentError('CONTEXT_COMPACTION_FAILED');
        }
    }

    private async validateSummarySource(
        summary: ContextSummary,
        source: ContextSummarySource,
        database: DatabaseExecutor
    ): Promise<void> {
        const fail = () => {
            throw new AgentError('CONTEXT_COMPACTION_FAILED');
        };
        if (this.sessionId === null) return fail();
        if (source.previous) {
            const previous = await findLatestContextCompaction(this.sessionId, database);
            const saved = previous ? readContextSummary(previous) : undefined;
            if (
                !saved ||
                saved.invalidatedAt !== undefined ||
                canonicalJson(saved) !== canonicalJson(source.previous)
            )
                return fail();
        }
        const boundary = await findContextMessageRow(
            this.sessionId,
            summary.firstKeptMessageId,
            database
        );
        if (!boundary) return fail();
        const sources = new Map(
            source.messages.map((message) => [message.id, message.fingerprint])
        );
        if (source.messages.some((message) => sources.get(message.id) !== message.fingerprint))
            return fail();
        const range = await findContextMessageRows(
            this.sessionId,
            { firstId: source.previous?.firstKeptMessageId, beforeId: summary.firstKeptMessageId },
            database
        );
        const retained = source.previous
            ? await findContextMessageRows(
                  this.sessionId,
                  {
                      ids: [...sources.keys()].filter(
                          (id) => id < source.previous!.firstKeptMessageId
                      ),
                  },
                  database
              )
            : [];
        const rows = [...retained, ...range];
        const byId = new Map(rows.map((row) => [row.id, row]));
        if (summary.systemMessageIds.some((id) => byId.get(id)?.role !== 'system')) return fail();
        for (const row of rows) {
            const expected = sources.get(row.id);
            // A summary-only assistant row emits no transport; a concurrent addition of text does.
            if (
                !expected &&
                row.role === 'assistant' &&
                !row.parts.some(
                    (part) => ['text', 'reasoning'].includes(part.type) && part.content.trim()
                )
            )
                continue;
            if (expected !== (await contextMessageSource(row)).fingerprint) return fail();
            sources.delete(row.id);
        }
        if (sources.size) return fail();
    }

    /** Commit summary, timeline position and already-reported usage as one checkpoint. */
    async persistContextSummary(
        summary: ContextSummaryRecord,
        calls: AiCallRecord[],
        source: ContextSummarySource
    ): Promise<number> {
        if (!this.turn || !this.attemptState) throw new Error('Compaction requires an active turn');
        const turnId = this.turn.id;
        const { text, ...metadata } = summary;
        const result = await db.transaction(async (tx) => {
            await this.validateSummarySource(summary, source, tx);
            const messageId =
                this.pendingOutputMessageId ??
                (await this.persistMessage({
                    role: 'assistant',
                    database: tx,
                }));
            const part = await appendMessagePart(
                messageId,
                {
                    type: 'context_compaction',
                    content: text,
                    data: JSON.stringify(metadata),
                    started_at: summary.createdAt,
                    ended_at: summary.createdAt,
                },
                tx
            );
            await updateSessionTurn({
                id: turnId,
                turnPatch: { response_message_id: messageId },
                database: tx,
            });
            const usagePatch = await this.persistUsage({ messageId: null, calls, database: tx });
            await updateSessionTurnUsage({ id: turnId, usagePatch, database: tx });
            return { messageId, partId: part.id, offset: part.sort_order + 1 };
        });
        this.pendingOutputMessageId = result.messageId;
        this.pendingOutputOffset = result.offset;
        this.turn = { ...this.turn, response_message_id: result.messageId };
        return result.partId;
    }

    /**
     * 把工具结果写回对应的 tool_call 片段。
     *
     * 工具执行服务已写入 output/status/duration；这里负责兜底补齐结果文本，
     * 并把结果附件挂到工具调用所在消息上（附件 data 记录 toolCallId 归属）。
     *
     * 结果**只能**落在 `tool_call` 片段上。片段主键丢了就按 `tool_call_id` 反查，
     * 实在找不到宁愿丢掉并报错，也绝不把结果写成一条助手文本——
     * 那会让工具输出混进模型正文，在对话里渲染成大段原始内容。
     */
    async persistToolResult(options: {
        result: string;
        toolCallId?: string | null;
        toolCallPartId: number | null;
        toolCallMessageId: number | null;
        attachments?: AttachmentIndex[];
    }): Promise<void> {
        const { result, toolCallId, attachments = [] } = options;
        let partId = options.toolCallPartId;

        // 只在拿到消息 id 时才反查：`tool_call_id` 只保证在单条消息内唯一，
        // 不限定的反查可能命中更早消息里的同 id 片段，把结果写错地方。
        if (partId === null && toolCallId && options.toolCallMessageId !== null) {
            const found = await findToolCallPartByCallId(toolCallId, options.toolCallMessageId);
            partId = found?.id ?? null;
        }

        if (partId === null) {
            throw new Error('TOOL_RESULT_TARGET_MISSING');
        }

        // 附件 hash 与落盘是纯文件 I/O，先于写事务完成，避免持写锁做 I/O。
        await this.host.prepareAttachments(attachments);

        await db.transaction(async (tx) => {
            const part = await setToolCallPartOutput(
                {
                    partId,
                    messageId: options.toolCallMessageId,
                    callId: toolCallId,
                    output: result,
                },
                tx
            );
            if (!part) {
                throw new Error('TOOL_RESULT_TARGET_MISSING');
            }

            if (attachments.length > 0) {
                const persisted = await Promise.all(
                    attachments.map((attachment) => this.persistAttachment(attachment, tx))
                );
                for (const [index, entity] of persisted.entries()) {
                    const source = attachments[index]!;
                    await createMessageAttachment(
                        {
                            message_id: part.message_id,
                            attachment_id: entity.id,
                            origin_path: source.originPath,
                            tool_call_id: part.tool_call_id,
                            tool_kind: part.tool_kind,
                        },
                        tx
                    );
                }
            }

            await refreshSessionMetadata(await this.ensureSessionId(tx), tx);
        });
    }

    /**
     * 片段边界写入正式 parts（推理开始/结束、正文结束）；没有定时快照。
     *
     * `identity.attemptGeneration` 必须等于当前 attempt 代次：一次在 attempt 切换
     * 之后才落地的迟到快照会被直接丢弃，不会写进新 attempt 的消息。
     */
    async persistOutputProgress(
        parts: PersistedOutputPart[],
        identity: { attemptGeneration: number; step: number }
    ): Promise<void> {
        if (!this.attemptState || parts.length === 0) return;
        if (identity.attemptGeneration !== this.attemptGeneration) return;
        // A snapshot from an older model step must not land after a newer step wrote.
        if (identity.step < this.lastProgressStep) return;
        this.lastProgressStep = identity.step;
        const normalized = normalizeOutputParts(parts);
        if (normalized.length === 0) return;
        const result = await this.persistOutputTransaction(async (tx, pendingPartDrafts) => {
            const messageId = await this.persistMessage({
                role: 'assistant',
                outputParts: normalized,
                database: tx,
                pendingPartDrafts,
            });
            const turn = await this.patchTurn({ response_message_id: messageId }, tx);
            return { messageId, turn };
        });
        this.pendingOutputMessageId = result.messageId;
        this.turn = result.turn;
    }

    async persistCheckpoint(checkpoint: PersistenceCheckpoint): Promise<void> {
        const attemptId = this.attemptState?.entity.id;
        if (attemptId === undefined) return;

        const checkpointJson = serializeCheckpointBoundary(checkpoint);
        // The single statement commits in SQLite before the query returns.
        await updateSessionTurnAttempt({
            id: attemptId,
            attemptPatch: { checkpoint_json: checkpointJson },
        });

        if (this.attemptState?.entity.id !== attemptId) return;
        this.attemptState = new AttemptState(
            {
                ...this.attemptState.entity,
                checkpoint_json: checkpointJson,
            },
            this.attemptState.startedAtMs
        );
    }

    private async ensureSessionId(database: DatabaseExecutor = db): Promise<number> {
        if (this.sessionId) {
            return this.sessionId;
        }

        if (this.sessionCreationPromise) {
            return this.sessionCreationPromise;
        }

        // 并发写入可能同时触发懒创建，这里用单实例 Promise 锁保证只落一条 session。
        const sessionCreationPromise = createSession(
            {
                session_id: crypto.randomUUID(),
                title: this.buildSessionTitle(this.prompt),
                model: this.model.model_id,
                permission_mode: this.permissionMode,
                speed_mode: this.speedMode,
                provider_id: this.model.provider_id,
            },
            database
        ).then((session) => {
            return session.id;
        });

        this.sessionCreationPromise = sessionCreationPromise;

        try {
            return await sessionCreationPromise;
        } finally {
            if (this.sessionCreationPromise === sessionCreationPromise) {
                this.sessionCreationPromise = null;
            }
        }
    }

    /**
     * `useAgent` 可能会先按“当前选中的标签”预创建会话，
     * 等真正解析出默认模型后，再由持久化层把会话的模型和提供方校准成最终值。
     */
    private async syncSessionIdentity(database: DatabaseExecutor = db): Promise<void> {
        if (!this.sessionId) {
            return;
        }

        await updateSession({
            id: this.sessionId,
            sessionPatch: {
                model: this.model.model_id,
                permission_mode: this.permissionMode,
                speed_mode: this.speedMode,
                provider_id: this.model.provider_id,
            },
            database,
        });
    }

    private async persistOutputTransaction<T>(
        write: (
            database: DatabaseExecutor,
            pendingPartDrafts: Map<number, MessagePartCreateData[]>
        ) => Promise<T>
    ): Promise<T> {
        const pendingPartDrafts = new Map<number, MessagePartCreateData[]>();
        const result = await db.transaction((tx) => write(tx, pendingPartDrafts));
        // Only committed parts can suppress a later progress or terminal write.
        for (const [messageId, parts] of pendingPartDrafts) {
            this.lastPartDrafts.set(messageId, parts);
        }
        return result;
    }

    private persistAttachment(
        attachment: AttachmentIndex,
        database: DatabaseExecutor
    ): Promise<AttachmentEntity> {
        const writer: AttachmentRecordWriter = Object.freeze({
            findByHash: (hash: string) => findAttachmentByHash(hash, database),
            create: (input: Parameters<AttachmentRecordWriter['create']>[0]) =>
                createAttachmentRecord(input, database),
        });
        return this.host.persistAttachment(attachment, writer);
    }

    private async persistMessage({
        role,
        content = '',
        outputParts = [],
        attachments = [],
        attachmentSources,
        database = db,
        sessionId,
        pendingPartDrafts,
    }: {
        role: MessageRole;
        content?: string;
        outputParts?: PersistedOutputPart[];
        attachments?: AttachmentEntity[];
        attachmentSources?: readonly AttachmentIndex[];
        database?: DatabaseExecutor;
        sessionId?: number;
        pendingPartDrafts?: Map<number, MessagePartCreateData[]>;
    }): Promise<number> {
        const resolvedSessionId = sessionId ?? (await this.ensureSessionId(database));

        const reusableMessageId =
            role === 'assistant' || role === 'tool_call' ? this.pendingOutputMessageId : null;
        let messageId: number;
        if (reusableMessageId !== null) {
            messageId = reusableMessageId;
            await updateMessage(messageId, { role }, database);
        } else {
            const message = await createMessage(
                {
                    session_id: resolvedSessionId,
                    role,
                },
                database
            );
            messageId = message.id;
        }

        const persistedParts = normalizeOutputParts(outputParts);
        const isOrderedOutputRole = role === 'assistant' || role === 'tool_call';
        const draftParts =
            isOrderedOutputRole && persistedParts.length > 0
                ? persistedParts.map((part, sortOrder) => ({
                      message_id: messageId,
                      type: part.type,
                      content: part.type === 'attachment' ? '' : part.content,
                      ...(part.type === 'attachment'
                          ? {
                                data: JSON.stringify({
                                    attachmentId: part.attachmentId,
                                    originPath: part.originPath,
                                }),
                            }
                          : {}),
                      ...(part.type === 'reasoning' && part.providerOptions
                          ? { data: JSON.stringify(part.providerOptions) }
                          : {}),
                      started_at: part.type === 'reasoning' ? (part.startedAt ?? null) : null,
                      ended_at: part.type === 'reasoning' ? (part.endedAt ?? null) : null,
                      sort_order: sortOrder + this.pendingOutputOffset,
                  }))
                : null;
        const previousDrafts = draftParts ? this.lastPartDrafts.get(messageId) : undefined;
        const partsChanged =
            draftParts !== null &&
            (!previousDrafts || !areSamePartDrafts(previousDrafts, draftParts));

        if (draftParts) {
            if (partsChanged) {
                await syncOutputParts(messageId, draftParts, database);
                pendingPartDrafts?.set(messageId, draftParts);
            }
        } else if (content) {
            await createMessageParts(
                [{ message_id: messageId, type: 'text', content, sort_order: 0 }],
                database
            );
        }

        // 有序输出（assistant/tool_call）复用同一消息时，内容未变则不重算会话摘要。
        // 新消息、非有序输出与新增内容仍需刷新，保证列表排序与预览及时更新。
        if (partsChanged || !isOrderedOutputRole || draftParts === null) {
            await refreshSessionMetadata(resolvedSessionId, database);
        }

        if (role === 'user' && attachments.length > 0) {
            for (const [index, entity] of attachments.entries()) {
                const source = attachmentSources?.[index];
                await createMessageAttachment(
                    {
                        message_id: messageId,
                        attachment_id: entity.id,
                        origin_path: entity.origin_path,
                        ...(source?.regionStrokes?.length
                            ? { region_strokes: source.regionStrokes }
                            : {}),
                    },
                    database
                );
            }
        }

        return messageId;
    }

    private async ensureTurnRecord(
        database: DatabaseExecutor = db,
        sessionId?: number,
        promptMessageId?: number | null,
        promptBreakdownJson?: string
    ): Promise<SessionTurnEntity> {
        if (this.turn) {
            return this.turn;
        }

        const resolvedSessionId = sessionId ?? (await this.ensureSessionId(database));

        const startedAt = Date.now();

        const turn = await createSessionTurn(
            {
                session_id: resolvedSessionId,
                model_id: this.model.id,
                model_name: this.model.name,
                provider_name: this.model.provider_name,
                task_id: this.taskId,
                execution_mode: this.executionMode,
                prompt_snapshot_json: this.promptSnapshotJson,
                prompt_breakdown_json: promptBreakdownJson,
                prompt_message_id: promptMessageId ?? this.userMessageId,
                response_message_id: null,
                status: 'streaming',
            },
            database
        );
        this.turnStartedAtMs = startedAt;
        return turn;
    }

    private async ensureAttemptRecord(
        attemptIndex: number,
        checkpoint: PersistenceCheckpoint,
        database: DatabaseExecutor = db,
        turnId?: number
    ): Promise<AttemptState> {
        if (this.attemptState) {
            return this.attemptState;
        }

        const resolvedTurnId = turnId ?? this.getTurnId();
        const startedAt = Date.now();
        const startedAtText = toDbTimestamp(new Date(startedAt));

        const attempt = await createSessionTurnAttempt(
            {
                turn_id: resolvedTurnId,
                attempt_index: attemptIndex,
                max_retries: this.maxRetries,
                status: 'streaming',
                checkpoint_json: serializeCheckpointBoundary(checkpoint),
                delivery_manifest_json: this.deliveryManifestJson,
                started_at: startedAtText,
                created_at: startedAtText,
                updated_at: startedAtText,
            },
            database
        );
        return new AttemptState(attempt, startedAt);
    }

    private async finishCurrentAttempt(
        status: TurnStatus,
        errorMessage: string | null = null,
        database: DatabaseExecutor = db
    ): Promise<AttemptState | null> {
        if (!this.attemptState) {
            return null;
        }

        const finishedAt = Date.now();
        const durationMs = this.attemptState.getDurationMs();
        const finishedAtText = toDbTimestamp(new Date(finishedAt));

        await updateSessionTurnAttempt({
            id: this.attemptState.entity.id,
            attemptPatch: {
                status,
                error_message: errorMessage,
                duration_ms: durationMs,
                finished_at: finishedAtText,
                updated_at: finishedAtText,
            },
            database,
        });

        return new AttemptState(
            {
                ...this.attemptState.entity,
                status,
                error_message: errorMessage,
                duration_ms: durationMs,
                finished_at: finishedAtText,
                updated_at: finishedAtText,
            },
            this.attemptState.startedAtMs
        );
    }

    private getTurnId(): number {
        if (!this.turn) {
            throw new Error('Session turn record not initialized');
        }

        return this.turn.id;
    }

    private getTurnDurationMs(): number | null {
        return this.turnStartedAtMs === null
            ? null
            : Math.max(0, Date.now() - this.turnStartedAtMs);
    }

    private async patchTurn(
        patch: SessionTurnUpdateData,
        database: DatabaseExecutor = db,
        usagePatch?: SessionTurnUsagePatch
    ): Promise<SessionTurnEntity | null> {
        if (!this.turn) {
            const turn = await this.ensureTurnRecord(database);
            this.turn = turn;
        }

        if (!this.turn) {
            return null;
        }

        try {
            await updateSessionTurn({
                id: this.turn.id,
                turnPatch: patch,
                usagePatch,
                database,
            });
            return {
                ...this.turn,
                ...patch,
            };
        } catch (persistError) {
            this.host.diagnostics.error(
                '[PersistenceProjector] Failed to update session turn record:',
                persistError
            );
            throw persistError;
        }
    }
}
