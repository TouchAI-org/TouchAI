// Copyright (c) 2026. 千诚. Licensed under GPL v3

import type { MiniappHistoryPart } from '@/types/miniapp/conversation';

import type {
    AgentStructuredPayload,
    AiTextPhase,
    ConversationPresentation,
    ConversationSemantic,
    ToolExecutionSource,
    WidgetPayload,
} from './presentation';
import type { PersistedImageSettings } from './task';
import { cloneTaskValue } from './task';

/** A Desktop resource reference, never a neutral provider input or a database row. */
export interface AttachmentReference {
    id: string;
    attachmentId?: number;
    hash?: string;
    type: 'image' | 'file';
    path: string;
    originPath: string;
    name: string;
    size?: number;
    preview?: string;
    mimeType?: string;
    supportStatus?: 'supported' | 'unsupported-image' | 'unsupported-file';
    draftInsertionOffset?: number;
    regionStrokes?: Array<{
        size: number;
        erase?: boolean;
        points: Array<{ x: number; y: number }>;
    }>;
}

export interface SelectedSkill {
    name: string;
    path: string;
}

/** Serialized input history stays editor-independent and retains its existing JSON shape. */
export interface InputHistoryDocument {
    type?: string;
    attrs?: Record<string, unknown>;
    content?: InputHistoryDocument[];
    marks?: { type: string; attrs?: Record<string, unknown>; [key: string]: unknown }[];
    text?: string;
    [key: string]: unknown;
}

/**
 * SearchView 与 agent 运行时共享的会话展示模型。
 */

/**
 * 工具调用状态常量。
 */
export const ToolCallStatus = {
    EXECUTING: 'executing',
    AWAITING_APPROVAL: 'awaiting_approval',
    COMPLETED: 'completed',
    ERROR: 'error',
    REJECTED: 'rejected',
    CANCELLED: 'cancelled',
} as const;

export type ToolCallStatus = (typeof ToolCallStatus)[keyof typeof ToolCallStatus];

/**
 * 单次工具调用在会话区的展示模型。
 *
 * `serverName/serverId` 对内置工具可选。
 */
export interface ToolCallInfo {
    id: string;
    name: string;
    namespacedName: string;
    source: ToolExecutionSource;
    serverName?: string;
    serverId?: number | null;
    sourceLabel?: string;
    arguments: Record<string, unknown>;
    builtinConversationSemantic?: ConversationSemantic;
    builtinPresentation?: ConversationPresentation;
    result?: string;
    isError?: boolean;
    status: ToolCallStatus;
    startedAt?: number;
    durationMs?: number;
    /** 工具产出的结构化载荷，用于渲染来源卡片与行内引用。 */
    structuredPayload?: AgentStructuredPayload;
}

export interface AssistantImagePart {
    id: string;
    type: 'image';
    asset: import('@touchai/models/contracts').ModelAssetReference;
}

export interface TextMessagePart {
    id: string;
    type: 'text';
    content: string;
    /** Live-only provider phase; restored history omits it. */
    phase?: AiTextPhase;
    /** Miniapp results are plain text and cannot create executable visual replies. */
    presentation?: 'plain';
}

export interface ReasoningMessagePart {
    id: string;
    type: 'reasoning';
    content: string;
    isStreaming: boolean;
    /** 思考片段开始生成的时间，用于实时展示思考耗时。 */
    startedAt?: number;
    /** 思考片段结束的墙钟时间。 */
    endedAt?: number;
}

export interface ToolCallMessagePart {
    id: string;
    type: 'tool_call';
    /** 工具数据直接内嵌在片段内，使 `parts` 成为唯一真相源。 */
    toolCall: ToolCallInfo;
}

export interface ApprovalMessagePart {
    id: string;
    type: 'approval';
    callId: string;
}

export interface WidgetMessagePart {
    id: string;
    type: 'widget';
    widgetId: string;
}

/** Live progress or the restored marker of a committed context checkpoint. */
export interface ContextCompactionMessagePart {
    id: string;
    type: 'context_compaction';
    state: 'compacting' | 'compacted';
}

/** User input shared by standalone prompts and in-turn steer parts. */
export interface UserMessageData {
    id: string;
    /** Local presentation binding; never serialized into message parts. */
    sourceMessageId?: number;
    content: string;
    attachments?: AttachmentReference[];
    inputSnapshot?: InputHistorySnapshot;
    operation?: 'language' | 'image';
    image?: PersistedImageSettings;
    timestamp: number;
    pendingDelivery?: 'queue' | 'priority';
}

/** Presentation of a delivered steer at its original position within one reply. */
export interface UserMessagePart extends UserMessageData {
    type: 'user_message';
}

export type SessionPart =
    | AssistantImagePart
    | MiniappHistoryPart
    | TextMessagePart
    | ReasoningMessagePart
    | ToolCallMessagePart
    | ApprovalMessagePart
    | WidgetMessagePart
    | ContextCompactionMessagePart
    | UserMessagePart;

/**
 * 会话区里真正被渲染出来的 widget 实体。
 *
 * `show_widget` 只是生成/更新它的工具动作；UI 与持久化层统一只关心 widget 本身。
 */
export interface WidgetInfo extends WidgetPayload {
    id: string;
    updatedAt: number;
}

/**
 * 会话内审批卡片模型。
 */
export interface ToolApprovalInfo {
    id: string;
    callId: string;
    status: 'pending' | 'rejected' | 'cancelled';
    title: string;
    description: string;
    command: string;
    riskLabel: string;
    reason: string;
    commandLabel: string;
    approveLabel: string;
    rejectLabel: string;
    enterHint: string;
    escHint: string;
    keyboardApproveAt: number;
    resolutionText?: string;
}

/**
 * 当前等待用户决策的审批上下文。
 *
 * SearchView 键盘层会消费它，把 Enter/Esc 改造成审批快捷键。
 */
export interface PendingToolApproval {
    callId: string;
    messageId: string;
    title: string;
    description: string;
    command: string;
    riskLabel: string;
    reason: string;
    approveLabel: string;
    rejectLabel: string;
    enterHint: string;
    escHint: string;
    keyboardApproveAt: number;
    /**
     * In-memory identity of the runtime interaction that produced this pending
     * approval. It is never persisted; decisions must carry it back so a stale
     * decision (for example a callId reused by a later attempt) is rejected.
     */
    decisionId?: string;
}

export interface InputHistorySnapshot {
    text: string;
    attachments: AttachmentReference[];
    skills?: SelectedSkill[];
    editorDoc?: InputHistoryDocument;
    excludeFromHistory?: boolean;
}

function cloneJsonContent<T>(value: T): T {
    if (typeof structuredClone === 'function') {
        try {
            return structuredClone(value);
        } catch {
            // 回退到 JSON 克隆，兼容可序列化的响应式对象。
        }
    }

    return JSON.parse(JSON.stringify(value)) as T;
}

function isValidInputHistoryAttachment(
    attachment: AttachmentReference | null | undefined
): attachment is AttachmentReference {
    return Boolean(
        attachment &&
        typeof attachment.id === 'string' &&
        (attachment.type === 'image' || attachment.type === 'file') &&
        typeof attachment.path === 'string' &&
        typeof attachment.originPath === 'string' &&
        typeof attachment.name === 'string'
    );
}

export function cloneInputHistorySnapshot(
    snapshot: InputHistorySnapshot | null | undefined
): InputHistorySnapshot | null {
    if (!snapshot) {
        return null;
    }

    const attachments = snapshot.attachments
        .filter(isValidInputHistoryAttachment)
        .map((attachment) => cloneTaskValue(attachment));

    return {
        text: snapshot.text,
        attachments,
        ...(snapshot.skills?.length
            ? {
                  skills: snapshot.skills.map((skill) => ({
                      name: skill.name,
                      path: skill.path,
                  })),
              }
            : {}),
        ...(snapshot.editorDoc ? { editorDoc: cloneJsonContent(snapshot.editorDoc) } : {}),
        ...(snapshot.excludeFromHistory ? { excludeFromHistory: true } : {}),
    };
}

export function createInputHistorySnapshot(input: {
    text: string;
    attachments?: AttachmentReference[] | null;
    skills?: SelectedSkill[] | null;
    editorDoc?: InputHistoryDocument | null;
    excludeFromHistory?: boolean;
}): InputHistorySnapshot {
    return (
        cloneInputHistorySnapshot({
            text: input.text,
            attachments: input.attachments ?? [],
            ...(input.skills?.length ? { skills: input.skills } : {}),
            ...(input.editorDoc ? { editorDoc: input.editorDoc } : {}),
            ...(input.excludeFromHistory ? { excludeFromHistory: true } : {}),
        }) ?? {
            text: input.text,
            attachments: [],
            ...(input.skills?.length ? { skills: input.skills } : {}),
            ...(input.excludeFromHistory ? { excludeFromHistory: true } : {}),
        }
    );
}

export function hasInputHistorySnapshotContent(snapshot: InputHistorySnapshot): boolean {
    return (
        snapshot.text.trim().length > 0 ||
        snapshot.attachments.length > 0 ||
        (snapshot.skills?.length ?? 0) > 0
    );
}

export function getInputHistorySnapshotKey(snapshot: InputHistorySnapshot): string {
    return JSON.stringify({
        text: snapshot.text,
        excludeFromHistory: snapshot.excludeFromHistory === true,
        attachments: snapshot.attachments.map((attachment) => ({
            id: attachment.id,
            attachmentId: attachment.attachmentId ?? null,
            hash: attachment.hash ?? null,
            type: attachment.type,
            path: attachment.path,
            originPath: attachment.originPath,
            name: attachment.name,
        })),
        skills: (snapshot.skills ?? []).map((skill) => ({
            name: skill.name,
            path: skill.path,
        })),
    });
}

export interface SessionMessage extends UserMessageData {
    imageGeneration?: 'queued' | 'generating';
    imageGenerationCount?: number;
    role: 'user' | 'assistant';
    reasoning?: string;
    /**
     * 当同一轮已经有可见回复时，取消/失败等收尾状态应挂在当前 assistant 消息上，
     * 而不是额外拆成一条新的 assistant turn。
     */
    statusText?: string;
    approvals?: ToolApprovalInfo[];
    widgets?: WidgetInfo[];
    parts: SessionPart[];
    runStartedAt?: number;
    /** Elapsed turn time, including retries and in-turn steering. */
    runDurationMs?: number;
    runStatus?: 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
    isStreaming?: boolean;
    isCancelled?: boolean;
    isError?: boolean;
    isRetrying?: boolean;
}

export interface LoadedSessionInfo {
    sessionId: number;
    title: string;
    modelId: string | null;
    providerId: number | null;
}
