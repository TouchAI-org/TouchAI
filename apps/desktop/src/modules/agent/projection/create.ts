// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3

/**
 * 任务投影器（协调层）。
 *
 * 负责把底层运行事件整理成 UI 可直接消费的任务快照。
 * Widget、审批、工具调用三个子关注点分别由同目录下的对应模块承载，
 * 本文件只保留核心生命周期、消息管理和跨子关注点的编排逻辑。
 */

import type {
    PendingToolApproval,
    SessionMessage,
    TextMessagePart,
    ToolApprovalInfo,
} from '../contracts/history';
import { cloneInputHistorySnapshot, createInputHistorySnapshot } from '../contracts/history';
import type { AgentInitialUserMessageMetadata } from '../contracts/host';
import type { ProjectionTaskEvent } from '../contracts/observation';
import type {
    AgentPresentationChunk,
    AgentPresentationMessages,
    AgentPresentationTools,
    AiTextPhase,
    PresentedTextAppend,
    ToolApprovalDecisionRequest,
    ToolEvent,
} from '../contracts/presentation';
import type {
    DeliveredPendingUserMessage,
    PendingUserQuestionView,
    StartSessionTaskOptions,
    TaskViewSnapshot,
} from '../contracts/task';
import { createReasoningPart, createTextPart, selectToolCalls } from '../history/parts';
import { type InteractionRelease, ProjectionDecisions } from './decisions';
import {
    attachStatusText,
    cloneValue,
    createDerivedStatusMessage,
    createTaskModelFromToolEvent,
    isCancellationStatusText,
    isTerminalStatus,
} from './helpers';
import { createToolCallProjection } from './toolCalls';
import {
    type ApprovalSettlementResult,
    ProjectionUserPrompts,
    removeToolApproval,
    resolveApprovalResolutionText,
    updateToolApproval,
} from './userPrompts';
import { ProjectionWidgets } from './widgets';

interface CheckpointPresentation {
    sessionHistory: SessionMessage[];
    activeAssistantMessageId: string | null;
    response: string;
    reasoning: string;
}

/**
 * 任务投影器。
 *
 * 仍放在 `task` 层内部，而不是单独暴露给页面层，
 * 因为这些状态归并规则本质上属于"任务真相源如何对外呈现"的内部实现。
 */
export class SessionTaskProjection {
    private response = '';
    private reasoning = '';
    private activeAssistantMessageId: string | null = null;
    private lastCheckpointPresentation: CheckpointPresentation | null = null;
    private runStartedAt?: number;
    private currentTextPhase?: AiTextPhase;
    private activeTextPartId?: string;
    private textBlockOpen = false;
    private readonly runMessageIds = new Set<string>();
    private initialUserMessageId: string | null = null;

    private readonly widgets: ProjectionWidgets;
    private readonly userPrompts = new ProjectionUserPrompts();
    private readonly toolCalls: ReturnType<typeof createToolCallProjection>;
    private readonly decisions = new ProjectionDecisions();

    constructor(
        private readonly snapshot: TaskViewSnapshot,
        private readonly publish: () => void,
        private readonly messages: AgentPresentationMessages,
        tools: AgentPresentationTools,
        private readonly onTextAppended?: (append: PresentedTextAppend) => void
    ) {
        this.widgets = new ProjectionWidgets(tools.widgetToolName);
        this.toolCalls = createToolCallProjection(tools);
    }

    // ────────────────────── 公共 API ──────────────────────

    bootstrap(
        history: SessionMessage[],
        prompt: string,
        attachments: StartSessionTaskOptions['attachments'],
        inputSnapshot?: StartSessionTaskOptions['inputSnapshot'],
        userMessageId?: string,
        inputText?: string
    ): void {
        this.runStartedAt = Date.now();
        this.runMessageIds.clear();
        this.snapshot.sessionHistory = cloneValue(history);
        const snapshotAttachments = inputSnapshot?.attachments ?? attachments ?? [];
        const userInputSnapshot = createInputHistorySnapshot({
            text: inputText ?? inputSnapshot?.text ?? prompt,
            attachments: snapshotAttachments,
            skills: inputSnapshot?.skills ?? [],
            editorDoc: inputSnapshot?.editorDoc,
            excludeFromHistory: inputSnapshot?.excludeFromHistory,
        });
        const messageId = userMessageId ?? crypto.randomUUID();
        this.initialUserMessageId = messageId;
        this.snapshot.sessionHistory.push({
            id: messageId,
            role: 'user',
            content: prompt,
            attachments: snapshotAttachments.length ? cloneValue(snapshotAttachments) : undefined,
            inputSnapshot: cloneInputHistorySnapshot(userInputSnapshot) ?? undefined,
            parts: [],
            timestamp: Date.now(),
        });

        this.createStreamingAssistantMessage();
        this.snapshot.status = 'running';
        this.syncPendingApprovalState();
        this.touch();
        this.publish();
    }

    updateInitialUserMessage(metadata: AgentInitialUserMessageMetadata): void {
        const message = this.snapshot.sessionHistory.find(
            (entry) => entry.id === this.initialUserMessageId && entry.role === 'user'
        );
        if (!message) return;
        message.content = metadata.content;
        if (metadata.operation) message.operation = metadata.operation;
        if (metadata.image) message.image = metadata.image;
        this.touch();
        this.publish();
    }

    getActiveAssistantMessageId(): string | null {
        return this.activeAssistantMessageId;
    }

    syncModel(model: TaskViewSnapshot['currentModel'], switches: number): void {
        this.snapshot.currentModel = model;
        this.snapshot.modelSwitchCount = switches;
        this.touch();
        this.publish();
    }

    /**
     * 纯格式化：生成审批展示数据，不登记等待、不创建 Promise。
     */
    formatApproval(payload: ToolApprovalDecisionRequest): PendingToolApproval {
        return this.userPrompts.formatApproval(this.activeAssistantMessageId, payload);
    }

    /**
     * 把已经登记的审批渲染成卡片与工具调用状态，并对外发布。
     *
     * 等待权与 resolver 归 `TaskInteractions`；这里只做展示同步。
     */
    renderApproval(display: PendingToolApproval, payload: ToolApprovalDecisionRequest): void {
        const messageId = this.activeAssistantMessageId;
        this.userPrompts.renderApprovalCard(
            this.snapshot.sessionHistory,
            messageId,
            display,
            payload
        );
        if (messageId) {
            this.toolCalls.updateToolCallStatus(
                this.snapshot.sessionHistory,
                messageId,
                display.callId,
                (toolCall) => {
                    toolCall.status = 'awaiting_approval';
                }
            );
        }

        this.syncPendingApprovalState();
        this.touch();
        this.publish();
    }

    /** 把已经登记的提问渲染成工具调用等待状态，并对外发布。 */
    renderQuestion(record: PendingUserQuestionView): void {
        const messageId = record.sourceMessageId || null;
        if (messageId) {
            this.toolCalls.updateToolCallStatus(
                this.snapshot.sessionHistory,
                messageId,
                record.callId,
                (toolCall) => {
                    toolCall.status = 'awaiting_approval';
                }
            );
        }

        this.syncPendingApprovalState();
        this.touch();
        this.publish();
    }

    observeApproval(display: PendingToolApproval, payload: ToolApprovalDecisionRequest): void {
        this.decisions.recordApproval(display);
        this.renderApproval(display, payload);
    }

    observeQuestion(record: PendingUserQuestionView): void {
        this.decisions.recordQuestion(record);
        this.renderQuestion(record);
    }

    observeResolution(decisionId: string, approved: boolean | null, reason?: string): void {
        const release = this.decisions.resolve(decisionId, approved === true);
        this.applyInteractionSettlements(release, reason);
        this.syncPendingApprovalState();
        this.touch();
        this.publish();
    }

    clearPendingApprovals(reason = this.messages.tt('请求已取消')): void {
        this.applyInteractionSettlements(this.decisions.clear(), reason);
        this.syncPendingApprovalState();
        this.touch();
        this.publish();
    }

    private applyInteractionSettlements(release: InteractionRelease, reason?: string): void {
        const settledCallIds = new Set(release.approvals.map((item) => item.display.callId));
        for (const item of release.approvals) {
            this.applyApprovalSettlement(
                this.buildSettlementResult(item.display, item.approved, reason)
            );
        }
        for (const result of reason
            ? this.collectDisplayedApprovalSettlements(reason, settledCallIds)
            : []) {
            this.applyApprovalSettlement(result);
        }
    }

    private finishReasoningPart(message: SessionMessage): void {
        const part = message.parts[message.parts.length - 1];
        if (part?.type !== 'reasoning' || !part.isStreaming) return;
        part.isStreaming = false;
        if (part.startedAt !== undefined) {
            part.endedAt = Date.now();
        }
        // 无正文的 start/end 只用于实时占位，不留下空历史块。
        if (!part.content.trim()) message.parts.pop();
    }

    private closeTextBlock(): void {
        this.currentTextPhase = undefined;
        this.activeTextPartId = undefined;
        this.textBlockOpen = false;
    }

    private appendText(part: TextMessagePart, content: string): void {
        const offset = part.content.length;
        part.content += content;
        this.onTextAppended?.({ partId: part.id, offset, content });
    }

    private pushTextPart(message: SessionMessage, content: string): void {
        const part = createTextPart(content, this.currentTextPhase);
        this.activeTextPartId = part.id;
        message.parts.push(part);
        this.onTextAppended?.({ partId: part.id, offset: 0, content });
    }

    private clearPendingCompaction(message: SessionMessage): void {
        message.parts = message.parts.filter(
            (part) => part.type !== 'context_compaction' || part.state !== 'compacting'
        );
    }

    private freezeRunDuration(message: SessionMessage, durationMs?: number): void {
        if (message.runDurationMs !== undefined) {
            return;
        }
        message.runDurationMs = Math.max(
            0,
            durationMs ?? Date.now() - (message.runStartedAt ?? message.timestamp)
        );
    }

    private settleRunMessages(status: 'completed' | 'failed' | 'cancelled'): void {
        for (const message of this.snapshot.sessionHistory) {
            if (this.runMessageIds.has(message.id) && message.runStatus === 'running') {
                message.runStatus = status;
            }
        }
    }

    private handleCompaction(
        message: SessionMessage,
        event: NonNullable<AgentPresentationChunk['contextCompaction']>
    ): void {
        // Cached summaries can be replayed after a retry or view reattachment.
        for (const item of this.snapshot.sessionHistory) {
            const existing = item.parts.find(
                (part) => part.type === 'context_compaction' && part.id === event.id
            );
            if (existing?.type !== 'context_compaction') continue;
            if (event.state === 'failed')
                item.parts = item.parts.filter((part) => part !== existing);
            else existing.state = event.state;
            return;
        }
        if (event.state === 'failed') return;
        this.finishReasoningPart(message);
        message.parts.push({ id: event.id, type: 'context_compaction', state: event.state });
    }

    handleChunk(chunk: AgentPresentationChunk): void {
        if (chunk.userMessageSource) {
            const binding = chunk.userMessageSource;
            const user = [...this.snapshot.sessionHistory]
                .reverse()
                .find(
                    (message) =>
                        message.role === 'user' &&
                        (!binding.messageId || message.id === binding.messageId)
                );
            if (user) {
                user.sourceMessageId = binding.sourceId;
                this.touch();
                this.publish();
            }
            return;
        }
        const assistantMessage = this.getActiveAssistantMessage();
        if (!assistantMessage) {
            return;
        }

        if (chunk.contextCompaction) {
            this.handleCompaction(assistantMessage, chunk.contextCompaction);
            this.touch();
            this.publish();
            return;
        }

        if (chunk.toolEvent?.type === 'request_retry') {
            this.clearPendingCompaction(assistantMessage);
            this.finishReasoningPart(assistantMessage);
            this.handleRetryEvent(assistantMessage, chunk.toolEvent);
            return;
        }

        // The retry text describes the wait, not the answer; the next attempt's output replaces it.
        assistantMessage.statusText = undefined;

        if (chunk.imageGeneration) assistantMessage.imageGeneration = chunk.imageGeneration;
        if (chunk.imageGenerationCount)
            assistantMessage.imageGenerationCount = chunk.imageGenerationCount;
        if (chunk.asset) {
            // Split visible text at media without losing the provider's open-block phase.
            this.activeTextPartId = undefined;
            this.finishReasoningPart(assistantMessage);
            assistantMessage.parts.push({
                id: crypto.randomUUID(),
                type: 'image',
                asset: chunk.asset.reference,
            });
        }
        if (chunk.reasoningState === 'start') {
            this.closeTextBlock();
            this.finishReasoningPart(assistantMessage);
            assistantMessage.parts.push(createReasoningPart('', true));
        }

        if (chunk.reasoning) {
            this.closeTextBlock();
            this.reasoning += chunk.reasoning;
            assistantMessage.reasoning = this.reasoning;
            const lastPart = assistantMessage.parts[assistantMessage.parts.length - 1];
            if (lastPart?.type === 'reasoning' && lastPart.isStreaming) {
                lastPart.content += chunk.reasoning;
            } else {
                assistantMessage.parts.push(createReasoningPart(chunk.reasoning, true));
            }
        }

        if (
            chunk.reasoningState === 'end' ||
            chunk.content ||
            chunk.done ||
            chunk.toolBoundary ||
            chunk.toolEvent
        ) {
            this.finishReasoningPart(assistantMessage);
        }

        if (chunk.textState === 'start') {
            this.currentTextPhase = chunk.textPhase;
            this.activeTextPartId = undefined;
            this.textBlockOpen = true;
        }

        if (chunk.content) {
            this.response += chunk.content;
            assistantMessage.content = this.response;
            if (this.textBlockOpen) {
                const activePart = assistantMessage.parts.find(
                    (candidate) => candidate.id === this.activeTextPartId
                );
                if (activePart?.type === 'text') {
                    this.appendText(activePart, chunk.content);
                } else {
                    this.pushTextPart(assistantMessage, chunk.content);
                }
            } else {
                const lastPart = assistantMessage.parts[assistantMessage.parts.length - 1];
                if (lastPart?.type === 'text') {
                    this.activeTextPartId = lastPart.id;
                    if (this.currentTextPhase && !lastPart.phase) {
                        lastPart.phase = this.currentTextPhase;
                    }
                    this.appendText(lastPart, chunk.content);
                } else {
                    this.pushTextPart(assistantMessage, chunk.content);
                }
            }
        }

        if (chunk.textState === 'end') {
            const part = assistantMessage.parts.find(
                (candidate) => candidate.id === this.activeTextPartId
            );
            if (chunk.textPhase && part?.type === 'text' && !part.phase) {
                part.phase = chunk.textPhase;
            }
            this.closeTextBlock();
        }

        if (chunk.toolEvent) {
            this.closeTextBlock();
            this.handleToolEvent(assistantMessage, chunk.toolEvent);
        }
        if (chunk.done) {
            this.closeTextBlock();
        }

        this.touch();
        this.publish();
    }

    /** Delivered steering stays inside the current reply, at the tool boundary. */
    deliverPendingUserMessages(messages: DeliveredPendingUserMessage[]): void {
        if (messages.length === 0) {
            return;
        }

        // 只转换仍处于待发区的消息。事件重复到达时不能再次插入，
        // 否则同一个气泡会在历史里出现两次。
        const pendingIds = new Set(this.snapshot.pendingUserMessages.map((message) => message.id));
        const deliveredMessages = messages.filter((message) => pendingIds.has(message.id));
        if (deliveredMessages.length === 0) {
            return;
        }

        const deliveredIds = new Set(deliveredMessages.map((message) => message.id));
        this.snapshot.pendingUserMessages = this.snapshot.pendingUserMessages.filter(
            (message) => !deliveredIds.has(message.id)
        );

        const assistantMessage =
            this.getActiveAssistantMessage() ?? this.createStreamingAssistantMessage();
        this.clearPendingCompaction(assistantMessage);
        this.finishReasoningPart(assistantMessage);
        this.closeTextBlock();

        for (const message of deliveredMessages) {
            const snapshot = createInputHistorySnapshot({
                text: message.prompt,
                attachments: message.attachments,
                editorDoc: message.inputSnapshot?.editorDoc,
                excludeFromHistory: message.inputSnapshot?.excludeFromHistory,
                skills: message.inputSnapshot?.skills,
            });
            assistantMessage.parts.push({
                type: 'user_message',
                id: message.id,
                sourceMessageId: message.sourceMessageId,
                content: message.prompt,
                attachments: message.attachments.length
                    ? cloneValue(message.attachments)
                    : undefined,
                inputSnapshot: cloneInputHistorySnapshot(snapshot) ?? undefined,
                timestamp: message.timestamp ?? Date.now(),
            });
        }

        this.touch();
        this.publish();
    }

    /**
     * A pending message that cannot be delivered leaves the queue instead of
     * being retried on the next turn. The runtime has already notified the user
     * with the reason, so this only keeps the visible queue honest.
     */
    rejectPendingUserMessages(messageIds: string[]): void {
        const rejectedIds = new Set(messageIds);
        if (rejectedIds.size === 0) {
            return;
        }

        const next = this.snapshot.pendingUserMessages.filter(
            (message) => !rejectedIds.has(message.id)
        );
        if (next.length === this.snapshot.pendingUserMessages.length) {
            return;
        }

        this.snapshot.pendingUserMessages = next;
        this.touch();
        this.publish();
    }

    markCompleted(durationMs?: number): void {
        const assistantMessage = this.getActiveAssistantMessage();
        if (assistantMessage) {
            this.clearPendingCompaction(assistantMessage);
            this.finishReasoningPart(assistantMessage);
            assistantMessage.isStreaming = false;
            assistantMessage.statusText = undefined;
            this.freezeRunDuration(assistantMessage, durationMs);
        }

        this.snapshot.status = 'completed';
        this.settleRunMessages('completed');
        this.syncPendingApprovalState();
        this.touch();
        this.publish();
    }

    markFailed(errorMessage: string, displayMessage = errorMessage, durationMs?: number): void {
        const statusText = this.messages.tt('请求失败: {error}', { error: displayMessage });
        let shouldCreateStandaloneStatus = true;
        const assistantMessage = this.getActiveAssistantMessage();
        if (assistantMessage) {
            this.clearPendingCompaction(assistantMessage);
            this.finishReasoningPart(assistantMessage);
            const shouldKeepAssistantMessage =
                assistantMessage.imageGeneration ||
                this.hasVisibleAssistantContent(assistantMessage);
            if (shouldKeepAssistantMessage) {
                assistantMessage.isStreaming = false;
                attachStatusText(assistantMessage, statusText);
                this.freezeRunDuration(assistantMessage, durationMs);
                shouldCreateStandaloneStatus = false;
            } else {
                this.removeSessionMessageById(assistantMessage.id);
            }
        }

        if (shouldCreateStandaloneStatus) {
            this.snapshot.sessionHistory.push(
                createDerivedStatusMessage(statusText, {
                    isError: true,
                })
            );
        }
        this.snapshot.status = 'failed';
        this.settleRunMessages('failed');
        this.snapshot.error = displayMessage;
        this.syncPendingApprovalState();
        this.touch();
        this.publish();
    }

    markCancelled(durationMs?: number): void {
        const cancellationText = this.messages.tt('请求已取消');
        this.markActiveToolCallsCancelled(cancellationText);

        let shouldCreateStandaloneStatus = true;
        const assistantMessage = this.getActiveAssistantMessage();
        if (assistantMessage) {
            this.clearPendingCompaction(assistantMessage);
            this.finishReasoningPart(assistantMessage);
            const shouldKeepAssistantMessage =
                assistantMessage.imageGeneration ||
                this.hasVisibleAssistantContent(assistantMessage);
            if (!shouldKeepAssistantMessage) {
                this.removeSessionMessageById(assistantMessage.id);
            } else {
                assistantMessage.isStreaming = false;
                attachStatusText(assistantMessage, cancellationText);
                this.freezeRunDuration(assistantMessage, durationMs);
                shouldCreateStandaloneStatus = false;
            }
        }

        if (shouldCreateStandaloneStatus && this.snapshot.sessionHistory.length > 0) {
            this.snapshot.sessionHistory.push(
                createDerivedStatusMessage(cancellationText, {
                    isCancelled: true,
                })
            );
        }

        this.snapshot.status = 'cancelled';
        this.settleRunMessages('cancelled');
        this.syncPendingApprovalState();
        this.touch();
        this.publish();
    }

    syncTaskMetadata(event: ProjectionTaskEvent): void {
        if (event.type === 'task_started') {
            this.snapshot.sessionId = event.sessionId;
            this.snapshot.turnId = event.turnId;
            this.snapshot.currentModel = event.model;
            this.snapshot.error = null;
            this.snapshot.status = this.decisions.hasPending ? 'waiting_approval' : 'running';
            this.touch();
            this.publish();
            return;
        }

        if (event.type === 'checkpoint_committed') {
            this.captureCheckpointPresentation();
            this.touch();
            this.publish();
            return;
        }

        if (event.type === 'retry_scheduled') {
            this.snapshot.status = this.decisions.hasPending ? 'waiting_approval' : 'running';
            this.touch();
            this.publish();
            return;
        }

        if (event.type === 'user_messages_delivered') {
            this.deliverPendingUserMessages(event.messages);
            return;
        }

        if (event.type === 'user_messages_rejected') {
            this.rejectPendingUserMessages(event.messageIds);
            return;
        }

        if (event.type === 'task_completed') {
            this.snapshot.turnId = event.turnId;
            this.snapshot.currentModel = event.model;
            this.markCompleted(event.durationMs);
            return;
        }

        if (event.type === 'task_failed') {
            this.snapshot.turnId = event.turnId;
            this.markFailed(event.error, this.messages.errorText(event.error), event.durationMs);
            return;
        }

        if (event.type === 'task_cancelled') {
            this.snapshot.turnId = event.turnId;
            this.markCancelled(event.durationMs);
        }
    }

    // ────────────────────── 消息管理 ──────────────────────

    private getActiveAssistantMessage(): SessionMessage | undefined {
        if (!this.activeAssistantMessageId) {
            return undefined;
        }

        return this.snapshot.sessionHistory.find(
            (message) =>
                message.id === this.activeAssistantMessageId && message.role === 'assistant'
        );
    }

    private createStreamingAssistantMessage(): SessionMessage {
        const message: SessionMessage = {
            id: crypto.randomUUID(),
            role: 'assistant',
            content: '',
            parts: [],
            timestamp: Date.now(),
            runStartedAt: this.runStartedAt,
            runStatus: 'running',
            isStreaming: true,
        };

        this.snapshot.sessionHistory.push(message);
        this.runMessageIds.add(message.id);
        this.activeAssistantMessageId = message.id;
        return message;
    }

    private captureCheckpointPresentation(): void {
        this.lastCheckpointPresentation = {
            sessionHistory: cloneValue(this.snapshot.sessionHistory),
            activeAssistantMessageId: this.activeAssistantMessageId,
            response: this.response,
            reasoning: this.reasoning,
        };
    }

    private restoreCheckpointPresentation(): boolean {
        if (!this.lastCheckpointPresentation) {
            return false;
        }

        this.snapshot.sessionHistory = cloneValue(this.lastCheckpointPresentation.sessionHistory);
        this.activeAssistantMessageId = this.lastCheckpointPresentation.activeAssistantMessageId;
        this.response = this.lastCheckpointPresentation.response;
        this.reasoning = this.lastCheckpointPresentation.reasoning;

        return true;
    }

    private removeSessionMessageById(messageId: string): void {
        this.snapshot.sessionHistory = this.snapshot.sessionHistory.filter(
            (message) => message.id !== messageId
        );

        if (this.activeAssistantMessageId === messageId) {
            this.activeAssistantMessageId = null;
        }
    }

    private hasVisibleAssistantContent(message: SessionMessage): boolean {
        if (message.content.trim() || message.reasoning?.trim()) {
            return true;
        }

        const approvalCallIds = new Set(
            (message.approvals ?? []).map((approval) => approval.callId)
        );
        const widgetIds = new Set((message.widgets ?? []).map((widget) => widget.widgetId));
        const widgetBackedToolCallIds = new Set(
            (message.widgets ?? []).map((widget) => widget.callId)
        );

        return message.parts.some((part) => {
            if (part.type === 'image' || part.type === 'miniapp') return true;
            if (part.type === 'context_compaction') return part.state === 'compacted';
            if (part.type === 'user_message') return true;
            if (part.type === 'text' || part.type === 'reasoning') {
                return !!part.content.trim();
            }

            if (part.type === 'tool_call') {
                return (
                    !this.widgets.isHiddenBuiltinToolCall(part.toolCall.namespacedName) &&
                    !widgetBackedToolCallIds.has(part.toolCall.id)
                );
            }

            if (part.type === 'approval') {
                return approvalCallIds.has(part.callId);
            }

            return widgetIds.has(part.widgetId);
        });
    }

    // ────────────────────── 状态同步 ──────────────────────

    private touch(): void {
        this.snapshot.pendingToolApproval = cloneValue(this.decisions.pendingApproval);
        this.snapshot.pendingApprovals = cloneValue(this.decisions.pendingApprovals);
        this.snapshot.pendingUserQuestion = cloneValue(this.decisions.pendingQuestion);
        this.snapshot.updatedAt = Date.now();
    }

    private syncPendingApprovalState(): void {
        if (isTerminalStatus(this.snapshot.status)) {
            return;
        }

        this.snapshot.status = this.decisions.hasPending ? 'waiting_approval' : 'running';
    }

    // ────────────────────── 跨关注点编排 ──────────────────────

    private buildSettlementResult(
        display: PendingToolApproval,
        approved: boolean,
        resolutionText?: string
    ): ApprovalSettlementResult {
        const text = resolveApprovalResolutionText(approved, resolutionText);
        return {
            target: display,
            approved,
            resolutionText: text,
            isCancellationResolution: !approved && isCancellationStatusText(text),
        };
    }

    private collectDisplayedApprovalSettlements(
        reason: string,
        settledCallIds: Set<string>
    ): ApprovalSettlementResult[] {
        const results: ApprovalSettlementResult[] = [];
        const isCancellationResolution = isCancellationStatusText(reason);

        for (const message of this.snapshot.sessionHistory) {
            if (message.role !== 'assistant' || !message.approvals?.length) {
                continue;
            }

            for (const approval of message.approvals) {
                if (approval.status !== 'pending' || settledCallIds.has(approval.callId)) {
                    continue;
                }

                settledCallIds.add(approval.callId);
                results.push({
                    target: this.buildPendingApprovalTarget(message.id, approval),
                    approved: false,
                    resolutionText: reason,
                    isCancellationResolution,
                });
            }
        }

        return results;
    }

    private buildPendingApprovalTarget(
        messageId: string,
        approval: ToolApprovalInfo
    ): PendingToolApproval {
        return {
            callId: approval.callId,
            messageId,
            title: approval.title,
            description: approval.description,
            command: approval.command,
            riskLabel: approval.riskLabel,
            reason: approval.reason,
            approveLabel: approval.approveLabel,
            rejectLabel: approval.rejectLabel,
            enterHint: approval.enterHint,
            escHint: approval.escHint,
            keyboardApproveAt: approval.keyboardApproveAt,
        };
    }

    private applyApprovalSettlement(result: ApprovalSettlementResult): void {
        const { target, approved, isCancellationResolution } = result;
        const resolutionText = isCancellationResolution
            ? this.messages.tt('请求已取消')
            : result.resolutionText;

        this.toolCalls.updateToolCallStatus(
            this.snapshot.sessionHistory,
            target.messageId,
            target.callId,
            (toolCall) => {
                if (approved) {
                    toolCall.status = 'executing';
                    return;
                }

                toolCall.status = isCancellationResolution ? 'cancelled' : 'rejected';
                toolCall.isError = isCancellationResolution ? false : true;
                toolCall.result = resolutionText;
            }
        );

        if (approved) {
            removeToolApproval(this.snapshot.sessionHistory, target.messageId, target.callId);
        } else {
            updateToolApproval(
                this.snapshot.sessionHistory,
                target.messageId,
                target.callId,
                (approval) => {
                    approval.status = isCancellationResolution ? 'cancelled' : 'rejected';
                    approval.resolutionText = resolutionText;
                }
            );
        }
    }

    /**
     * 批量标记活跃工具调用为已取消。
     *
     * 横跨工具调用和 widget 两个子关注点：
     * 先通过 widget 管理器清理草稿，再更新工具调用状态。
     */
    private markActiveToolCallsCancelled(cancellationText: string): void {
        for (const message of this.snapshot.sessionHistory) {
            if (message.role !== 'assistant') {
                continue;
            }

            for (const toolCall of selectToolCalls(message)) {
                const shouldMarkCancelled =
                    toolCall.status === 'executing' ||
                    toolCall.status === 'awaiting_approval' ||
                    ((toolCall.status === 'rejected' || toolCall.status === 'error') &&
                        isCancellationStatusText(toolCall.result));

                if (!shouldMarkCancelled) {
                    continue;
                }

                this.widgets.finalizeToolCall(this.snapshot.sessionHistory, toolCall.id, {
                    removeDraft: true,
                });
                toolCall.status = 'cancelled';
                toolCall.isError = false;
                toolCall.result = cancellationText;
                this.toolCalls.syncBuiltInToolCallPresentation(toolCall);
            }
        }
    }

    // ────────────────────── 事件路由 ──────────────────────

    /**
     * 重试是待完成 assistant 回答的请求状态，不是单独的一轮回答。
     *
     * 状态文字挂在待完成消息上，由该消息的请求状态行呈现，因此始终贴着正在等待的回答；
     * 下一次尝试产出内容时清除，避免留下一条悬浮在对话里的状态记录。
     */
    private handleRetryEvent(
        assistantMessage: SessionMessage,
        toolEvent: Extract<ToolEvent, { type: 'request_retry' }>
    ): void {
        const retryText = this.messages.retryText(toolEvent.attempt, toolEvent.maxRetries);

        if (toolEvent.retryScope === 'checkpoint') {
            const shouldRollbackCheckpointPresentation =
                toolEvent.discardVisibleOutputSinceCheckpoint ||
                toolEvent.discardToolActivitySinceCheckpoint;
            if (shouldRollbackCheckpointPresentation) {
                this.restoreCheckpointPresentation();
            }
            const pendingAssistantMessage = this.getActiveAssistantMessage() ?? assistantMessage;
            attachStatusText(pendingAssistantMessage, retryText);
            this.snapshot.status = 'running';
            this.touch();
            this.publish();
            return;
        }

        const shouldKeepAssistantMessage = this.hasVisibleAssistantContent(assistantMessage);
        if (assistantMessage.imageGeneration && !shouldKeepAssistantMessage) {
            assistantMessage.imageGeneration = 'queued';
            attachStatusText(assistantMessage, retryText);
            this.snapshot.status = 'running';
            this.touch();
            this.publish();
            return;
        }
        if (shouldKeepAssistantMessage) {
            assistantMessage.isStreaming = false;
            assistantMessage.runStatus = 'interrupted';
            this.freezeRunDuration(assistantMessage);
        } else {
            this.removeSessionMessageById(assistantMessage.id);
        }

        this.response = '';
        this.reasoning = '';
        attachStatusText(this.createStreamingAssistantMessage(), retryText);
        this.snapshot.status = 'running';
        this.touch();
        this.publish();
    }

    private handleToolEvent(message: SessionMessage, toolEvent: ToolEvent): void {
        if (toolEvent.type === 'call_start') {
            this.toolCalls.upsertToolCall(message, toolEvent);
            return;
        }

        if (toolEvent.type === 'approval_required') {
            this.userPrompts.presentApproval(this.snapshot.sessionHistory, message.id, {
                callId: toolEvent.callId,
                title: toolEvent.title,
                description: toolEvent.description,
                command: toolEvent.command,
                riskLabel: toolEvent.riskLabel,
                reason: toolEvent.reason,
                commandLabel: toolEvent.commandLabel,
                approveLabel: toolEvent.approveLabel,
                rejectLabel: toolEvent.rejectLabel,
                enterHint: toolEvent.enterHint,
                escHint: toolEvent.escHint,
                keyboardApproveDelayMs: toolEvent.keyboardApproveDelayMs,
            });
            return;
        }

        if (toolEvent.type === 'approval_resolved') {
            // Display-only echo. The actual decision settled through the task owner
            // with a captured identity; this echo must never fabricate one to authorize.
            return;
        }

        if (toolEvent.type === 'result_delta') {
            this.toolCalls.updateToolCallStatus(
                this.snapshot.sessionHistory,
                message.id,
                toolEvent.callId,
                (toolCall) => {
                    toolCall.result = toolEvent.result;
                }
            );
            return;
        }

        if (toolEvent.type === 'widget_upsert') {
            this.widgets.upsertWidget(this.snapshot.sessionHistory, message.id, toolEvent);
            return;
        }

        if (toolEvent.type === 'widget_remove') {
            this.widgets.removeWidgetByWidgetId(
                this.snapshot.sessionHistory,
                toolEvent.widgetId,
                message.id
            );
            return;
        }

        if (toolEvent.type === 'call_end') {
            this.widgets.finalizeToolCall(this.snapshot.sessionHistory, toolEvent.callId, {
                removeDraft: toolEvent.isError || toolEvent.finalStatus === 'rejected',
            });
            this.toolCalls.updateToolCallStatus(
                this.snapshot.sessionHistory,
                message.id,
                toolEvent.callId,
                (toolCall) => {
                    toolCall.result = toolEvent.result;
                    toolCall.isError = toolEvent.isError;
                    if (toolEvent.structuredPayload) {
                        toolCall.structuredPayload = toolEvent.structuredPayload;
                    }
                    if (toolEvent.builtinConversationSemantic) {
                        toolCall.builtinConversationSemantic =
                            toolEvent.builtinConversationSemantic;
                    }
                    if (toolEvent.finalStatus === 'rejected') {
                        toolCall.status = 'rejected';
                    } else {
                        toolCall.status = toolEvent.isError ? 'error' : 'completed';
                    }
                    toolCall.durationMs = toolEvent.durationMs;
                }
            );
            this.syncPendingApprovalState();
            return;
        }

        if (toolEvent.type === 'model_switched') {
            this.snapshot.currentModel = createTaskModelFromToolEvent(
                toolEvent.toModel,
                this.snapshot.currentModel
            );
            this.snapshot.modelSwitchCount += 1;
        }
    }
}
