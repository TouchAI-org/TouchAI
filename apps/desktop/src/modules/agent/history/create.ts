import { readMiniappHistoryPart } from '@/types/miniapp/conversation';
import { isMiniappResultText } from '@/types/miniapp/results';
import { parseDbDateTimestamp } from '@/utils/date';
import { withoutImageSettingsPrompt } from '@/utils/imagePrompt';
import { normalizeString } from '@/utils/text';
import { z } from '@/utils/zod';

import { storedAssistantAssets } from '../contracts/assistantAsset';
import { readContextSummary } from '../contracts/context';
import { readStoredText as getMessageText } from '../contracts/contextRead';
import type {
    SelectedSkill,
    SessionMessage,
    ToolCallInfo,
    UserMessageData,
    WidgetInfo,
} from '../contracts/history';
import { createInputHistorySnapshot } from '../contracts/history';
import type {
    HistoryAttempt as SessionTurnAttemptHistoryRow,
    HistoryMessage as MessageRow,
    HistoryPart as MessagePartEntity,
    HistoryToolStatus as PersistedToolLogStatus,
    HistoryTurn as SessionTurnHistoryRow,
    SessionHistoryHost,
} from '../contracts/historyRead';
import {
    historyToolName as getToolCallName,
    readHistoryToolData as readToolCallData,
} from '../contracts/historyRead';
import type {
    AgentStructuredPayload as ToolEventStructuredPayload,
    ConversationSemantic as BuiltInToolConversationSemantic,
    WidgetPayload as ShowWidgetPayload,
} from '../contracts/presentation';
import type { PromptInputSnapshot, PromptSnapshot } from '../contracts/prompt';
import { isCancellationStatusText } from '../projection/helpers';
import { syncBuiltInToolCallPresentation as syncToolCallPresentation } from '../projection/toolCalls';
import { createPromptInputSnapshot } from '../prompt/serialization';
import { createReasoningPart, createTextPart, createToolCallPart, selectToolCalls } from './parts';
import {
    ensureAssistantWidgets,
    ensureWidgetPart,
    findWidgetTarget,
    findWidgetTargetByCallId,
    retargetWidgetPart,
    type WidgetTarget,
    type WidgetTargetLookups,
} from './widgets';

/**
 * A persisted widget snapshot carries the user-visible artifact, so its markup cannot
 * borrow the audit limits. It only needs to reject data the widget tool could never
 * produce; keep this aligned with the ShowWidget contract cap.
 */
const MAX_PERSISTED_WIDGET_HTML_CHARS = 120000;

/**
 * 持久化的 widget 快照。
 *
 * 历史导入 / 外部备份里的 `data` 可能是脏数据，逐字段校验后再使用；
 * 校验失败的快照被忽略，调用方回退到被截断的 `input`。
 */
const persistedShowWidgetSnapshotSchema = z.object({
    kind: z.literal('show_widget_snapshot'),
    widgetId: z.string().trim().min(1),
    title: z.string(),
    description: z.string(),
    html: z.string().max(MAX_PERSISTED_WIDGET_HTML_CHARS),
    mode: z.enum(['render', 'remove']),
});

/** Reconstruct committed history without importing another business module or an I/O owner. */
export function createSessionHistory(host: SessionHistoryHost) {
    const hydratePersistedAttachments = host.hydrateAttachments.bind(host);
    const messages = Object.freeze({
        tt: host.messages.tt.bind(host.messages),
        displayError: host.messages.displayError.bind(host.messages),
        retryText: host.messages.retryText.bind(host.messages),
    });
    const tt = messages.tt;
    const presentationTools = {
        resolveSemantic: host.tools.resolveSemantic.bind(host.tools),
        presentation: host.tools.presentation.bind(host.tools),
    };
    const SHOW_WIDGET_TOOL_NAME = host.tools.widgetToolName;
    const log = { error: host.diagnostics.error.bind(host.diagnostics) };
    type PersistedHistoryEntry = Omit<MessageRow, 'attachments'> & {
        attachments?: Awaited<ReturnType<typeof hydratePersistedAttachments>>;
        images: ReturnType<typeof storedAssistantAssets>;
        toolCalls?: ToolCallInfo[];
    };

    interface SessionHistoryBuildResult {
        history: SessionMessage[];
        historyIndexByPersistedMessageId: Map<number, number>;
    }

    interface BuildSessionHistoryOptions {
        messages: MessageRow[];
        turns: SessionTurnHistoryRow[];
        attempts: SessionTurnAttemptHistoryRow[];
        resolveServerName: (serverId: number | null) => string;
    }

    function normalizeDisplayName(namespacedName: string): string {
        const match = namespacedName.match(/^mcp__\d+__(.+)$/);
        if (match?.[1]) {
            return match[1];
        }

        return namespacedName.replace(/^builtin__/, '');
    }

    function parseToolArguments(raw: string | null): Record<string, unknown> {
        if (!raw) {
            return {};
        }

        try {
            const parsed: unknown = JSON.parse(raw);
            return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
                ? (parsed as Record<string, unknown>)
                : {};
        } catch {
            return {};
        }
    }

    function parseBuiltInConversationSemantic(
        raw: string | null | undefined
    ): BuiltInToolConversationSemantic | undefined {
        if (!raw) {
            return undefined;
        }

        try {
            const parsed = JSON.parse(raw) as Partial<BuiltInToolConversationSemantic>;
            return typeof parsed.action === 'string'
                ? {
                      action: parsed.action as BuiltInToolConversationSemantic['action'],
                      ...(typeof parsed.target === 'string' ? { target: parsed.target } : {}),
                  }
                : undefined;
        } catch {
            return undefined;
        }
    }

    /**
     * 解析并校验持久化的结构化载荷。
     *
     * 历史导入 / 外部备份里的 `data` 可能是脏数据，逐条校验并过滤。
     */
    function parseStructuredPayload(
        raw: string | null | undefined
    ): ToolEventStructuredPayload | undefined {
        if (!raw) {
            return undefined;
        }

        try {
            const parsed = JSON.parse(raw) as ToolEventStructuredPayload;
            if (!parsed || typeof parsed !== 'object') {
                return undefined;
            }

            if (parsed.kind === 'show_widget_snapshot') {
                const snapshot = persistedShowWidgetSnapshotSchema.safeParse(parsed);
                return snapshot.success ? snapshot.data : undefined;
            }

            if (parsed.kind !== 'web_search_sources' || !Array.isArray(parsed.sources)) {
                return undefined;
            }

            const sources = parsed.sources.filter(
                (source: (typeof parsed.sources)[number]) =>
                    Boolean(source) &&
                    typeof source.id === 'string' &&
                    typeof source.title === 'string' &&
                    typeof source.url === 'string' &&
                    /^https?:\/\//i.test(source.url)
            );

            return sources.length > 0 ? { ...parsed, sources } : undefined;
        } catch {
            return undefined;
        }
    }

    function syncBuiltInToolCallPresentation(toolCall: ToolCallInfo): void {
        syncToolCallPresentation(toolCall, presentationTools);
    }

    function getPromptSnapshotInputSkills(promptSnapshot?: PromptSnapshot): SelectedSkill[] {
        if (promptSnapshot?.inputSnapshot?.skills?.length) {
            return promptSnapshot.inputSnapshot.skills.map((skill) => ({
                name: skill.name,
                path: skill.path,
            }));
        }

        return (promptSnapshot?.skills ?? []).map((skill) => ({
            name: skill.name,
            path: skill.path,
        }));
    }

    function assertUnreachablePersistedToolStatus(value: never): never {
        throw new Error(`Unexpected persisted tool status: ${String(value)}`);
    }

    function mapPersistedToolResultStatus(
        toolStatus: PersistedToolLogStatus | null,
        resultText: string
    ): ToolCallInfo['status'] {
        if (toolStatus === null) {
            return 'completed';
        }

        switch (toolStatus) {
            case 'rejected':
                return 'rejected';
            case 'awaiting_approval':
                return 'awaiting_approval';
            case 'pending':
            case 'approved':
                return 'executing';
            case 'timeout':
                return 'error';
            case 'error':
                return isCancellationStatusText(resultText) ? 'cancelled' : 'error';
            case 'cancelled':
                return 'cancelled';
            case 'success':
                return 'completed';
        }

        return assertUnreachablePersistedToolStatus(toolStatus);
    }

    function isPersistedToolResultErrorStatus(
        toolStatus: PersistedToolLogStatus | null,
        resultText: string
    ): boolean {
        return mapPersistedToolResultStatus(toolStatus, resultText) === 'error';
    }

    function buildPersistedShowWidgetPayload(toolCall: ToolCallInfo): ShowWidgetPayload | null {
        if (toolCall.namespacedName !== SHOW_WIDGET_TOOL_NAME) {
            return null;
        }

        // Records written before snapshots existed fell back to the audit `input`, which is
        // truncated and redacted. Prefer the snapshot and keep that fallback for old rows.
        const snapshot =
            toolCall.structuredPayload?.kind === 'show_widget_snapshot'
                ? toolCall.structuredPayload
                : undefined;
        const mode = snapshot?.mode ?? (toolCall.arguments.mode === 'remove' ? 'remove' : 'render');
        const widgetId =
            snapshot?.widgetId ||
            normalizeString(toolCall.arguments.widgetId) ||
            (mode === 'render' ? toolCall.id : '');
        if (!widgetId) {
            return null;
        }

        const title =
            snapshot?.title ||
            normalizeString(toolCall.arguments.title) ||
            widgetId ||
            'ShowWidget';
        const description =
            snapshot?.description ||
            normalizeString(toolCall.arguments.description) ||
            'Inline generative artifact rendered in the answer.';
        const html =
            snapshot?.html ||
            normalizeString(toolCall.arguments.widget_code) ||
            normalizeString(toolCall.arguments.html);

        if (mode === 'render' && !html) {
            return null;
        }

        return {
            callId: toolCall.id,
            widgetId,
            title,
            description,
            html,
            mode,
            phase: 'ready',
        };
    }

    /** Convert each stored message once, keeping the database row and parts intact. */
    async function buildPersistedEntries(
        rows: MessageRow[],
        resolveServerName: (serverId: number | null) => string
    ): Promise<PersistedHistoryEntry[]> {
        return Promise.all(
            rows.map(async (row): Promise<PersistedHistoryEntry> => {
                const entry: PersistedHistoryEntry = {
                    ...row,
                    images: storedAssistantAssets(row.role === 'user' ? [] : row.attachments),
                    attachments:
                        row.role === 'user'
                            ? await hydratePersistedAttachments(row.attachments)
                            : undefined,
                };
                if (row.role === 'tool_call') {
                    entry.toolCalls = row.parts
                        .filter((part) => part.type === 'tool_call')
                        .map((part): ToolCallInfo => {
                            const data = readToolCallData(part);
                            const namespacedName = getToolCallName(data);
                            const source = data.toolKind;
                            const serverId =
                                data.toolKind === 'mcp' ? (data.server_id ?? null) : null;
                            const serverName =
                                serverId === null ? undefined : resolveServerName(serverId);
                            const resultText =
                                typeof data.output === 'string' ? data.output : undefined;
                            const call: ToolCallInfo = {
                                id: data.toolCallId,
                                name: normalizeDisplayName(namespacedName),
                                namespacedName,
                                source,
                                serverId,
                                serverName,
                                sourceLabel:
                                    source === 'builtin' ? '内置工具' : serverName || 'MCP 工具',
                                arguments: parseToolArguments(data.input),
                                builtinConversationSemantic:
                                    data.toolKind === 'builtin'
                                        ? parseBuiltInConversationSemantic(
                                              data.conversation_semantic_json
                                          )
                                        : undefined,
                                status: mapPersistedToolResultStatus(
                                    data.status ?? null,
                                    resultText ?? ''
                                ),
                                result: resultText,
                                isError: isPersistedToolResultErrorStatus(
                                    data.status ?? null,
                                    resultText ?? ''
                                ),
                                durationMs: data.duration_ms ?? undefined,
                                startedAt: parseDbDateTimestamp(part.created_at ?? row.created_at),
                                structuredPayload:
                                    data.toolKind === 'builtin'
                                        ? parseStructuredPayload(data.structured_payload_json)
                                        : undefined,
                            };
                            syncBuiltInToolCallPresentation(call);
                            return call;
                        });
                }
                return entry;
            })
        );
    }

    /** Restore output in stored order; tool results stay with their calls. */
    function appendAssistantOutput(
        message: SessionMessage,
        parts: MessagePartEntity[],
        images: PersistedHistoryEntry['images']
    ): void {
        for (const [index, part] of parts.entries()) {
            if (part.type === 'miniapp') {
                message.parts.push(readMiniappHistoryPart(part));
                continue;
            }
            if (part.type === 'text') {
                if (!part.content) continue;
                if (
                    parts[index + 1]?.type !== 'miniapp' ||
                    parts[index + 1]?.content !== part.content
                )
                    message.parts.push({
                        ...createTextPart(part.content),
                        ...(isMiniappResultText(part.data)
                            ? { presentation: 'plain' as const }
                            : {}),
                    });
                message.content += part.content;
            } else if (part.type === 'attachment' && images.has(part.sort_order)) {
                message.parts.push({
                    type: 'image',
                    id: `image-${part.id}`,
                    asset: images.get(part.sort_order)!,
                });
            } else if (part.type === 'reasoning') {
                appendReasoningPart(message, part);
                message.reasoning = `${message.reasoning ?? ''}${part.content}`;
            } else if (part.type === 'context_compaction') {
                const summary = readContextSummary(part);
                if (summary)
                    message.parts.push({
                        id: summary.id,
                        type: 'context_compaction',
                        state: 'compacted',
                    });
            }
        }
    }

    /**
     * 按位置把 `tool_call` 行的片段分成「正文」与「工具结果」。
     *
     * 工具结果的回退存储是「紧跟在工具调用之后的一串 text」，所以只把尾部连续
     * text 当结果；直接取「第一个 tool_call 之前」会丢弃工具调用后的 reasoning。
     */
    function splitToolCallRowParts(parts: MessagePartEntity[]): {
        prose: MessagePartEntity[];
        trailingResults: MessagePartEntity[];
    } {
        // 调用方已按 sort_order 排序；这里再排一次，让函数自包含、不依赖外部约定。
        const ordered = [...parts].sort(
            (left, right) => left.sort_order - right.sort_order || left.id - right.id
        );

        // 从末尾往回扫，收集连续的 text 片段
        let trailingStart = ordered.length;
        while (trailingStart > 0 && ordered[trailingStart - 1]!.type === 'text') {
            trailingStart -= 1;
        }

        // 整行都是 text（没有任何 tool_call）：都是正文，没有回退结果。
        if (trailingStart === 0) {
            return { prose: ordered, trailingResults: [] };
        }

        return {
            prose: ordered.slice(0, trailingStart),
            trailingResults: ordered.slice(trailingStart),
        };
    }
    function appendReasoningPart(message: SessionMessage, segment: MessagePartEntity): void {
        const part = createReasoningPart(segment.content);
        part.startedAt = segment.started_at ?? undefined;
        // An interrupted part stops at its last persisted wall-clock timestamp.
        part.endedAt =
            segment.ended_at ??
            (segment.started_at === null
                ? undefined
                : Math.max(segment.started_at, parseDbDateTimestamp(segment.updated_at)));
        message.parts.push(part);
    }

    function convertEntriesToSessionHistory(
        entries: PersistedHistoryEntry[],
        inputSnapshotsByMessageId: Map<number, PromptInputSnapshot>,
        turnSettingsByMessageId: Map<
            number,
            { operation?: 'language' | 'image'; image?: UserMessageData['image'] }
        >,
        turns: SessionTurnHistoryRow[]
    ): SessionHistoryBuildResult {
        const history: SessionMessage[] = [];
        const historyIndexByPersistedMessageId = new Map<number, number>();
        let activeAssistantMessage: SessionMessage | null = null;
        const activeAssistantEntryIds = new Set<number>();
        const turnsByPromptId = new Map(turns.map((turn) => [turn.prompt_message_id, turn]));
        const entryIndexes = new Map(entries.map((entry, index) => [entry.id, index]));
        let activeTurn: SessionTurnHistoryRow | undefined;
        const widgetsByCallId = new Map<string, WidgetTarget>();
        const widgetsByWidgetId = new Map<string, WidgetTarget>();
        const widgetLookups: WidgetTargetLookups = {
            widgetsByCallId,
            widgetsByWidgetId,
        };

        const indexPersistedWidget = (message: SessionMessage, widget: WidgetInfo): void => {
            const target = { message, widget };
            widgetsByCallId.set(widget.callId, target);
            widgetsByWidgetId.set(widget.widgetId, target);
        };

        const unindexPersistedWidget = (widget: WidgetInfo): void => {
            const widgetTarget = widgetsByWidgetId.get(widget.widgetId);
            if (widgetTarget?.widget === widget) {
                widgetsByWidgetId.delete(widget.widgetId);
            }

            const callTarget = widgetsByCallId.get(widget.callId);
            if (callTarget?.widget === widget) {
                widgetsByCallId.delete(widget.callId);
            }
        };

        const flushAssistantMessage = () => {
            if (!activeAssistantMessage) {
                return;
            }

            const historyIndex = history.length;
            history.push(activeAssistantMessage);
            for (const entryId of activeAssistantEntryIds) {
                historyIndexByPersistedMessageId.set(entryId, historyIndex);
            }
            activeAssistantMessage = null;
            activeAssistantEntryIds.clear();
        };

        const ensureAssistantMessage = (entry: PersistedHistoryEntry): SessionMessage => {
            if (!activeAssistantMessage) {
                activeAssistantMessage = {
                    id: `assistant-${entry.id}`,
                    role: 'assistant',
                    content: '',
                    parts: [],
                    timestamp: parseDbDateTimestamp(entry.created_at),
                };
            }

            activeAssistantEntryIds.add(entry.id);

            return activeAssistantMessage;
        };

        /**
         * ShowWidget 的 artifact 生命周期允许跨轮次更新或移除同一 widget。
         *
         * 历史回放需要按整段会话顺序重放这些变更，因此这里会跨 assistant message
         * 查找已登记的 widget，而不是只看当前消息。
         */
        const upsertPersistedWidget = (
            preferredMessage: SessionMessage,
            payload: ShowWidgetPayload,
            updatedAt: number
        ): WidgetInfo => {
            const preferredMessageId = preferredMessage.id;
            const targetMessage =
                findWidgetTarget(history, payload.widgetId, preferredMessageId, widgetLookups)
                    ?.message ??
                findWidgetTargetByCallId(history, payload.callId, preferredMessageId, widgetLookups)
                    ?.message ??
                preferredMessage;
            const widgets = ensureAssistantWidgets(targetMessage);
            const existingWidget =
                findWidgetTarget(history, payload.widgetId, targetMessage.id, widgetLookups)
                    ?.widget ??
                findWidgetTargetByCallId(history, payload.callId, targetMessage.id, widgetLookups)
                    ?.widget;

            if (existingWidget) {
                const previousWidgetId = existingWidget.widgetId;
                unindexPersistedWidget(existingWidget);
                Object.assign(existingWidget, payload, {
                    id: payload.widgetId,
                    updatedAt,
                });
                retargetWidgetPart(targetMessage, previousWidgetId, payload.widgetId);
                ensureWidgetPart(targetMessage, payload.widgetId);
                indexPersistedWidget(targetMessage, existingWidget);
                return existingWidget;
            }

            const widget: WidgetInfo = {
                id: payload.widgetId,
                ...payload,
                updatedAt,
            };
            widgets.push(widget);
            ensureWidgetPart(targetMessage, payload.widgetId);
            indexPersistedWidget(targetMessage, widget);
            return widget;
        };

        const removePersistedWidgetByWidgetId = (widgetId: string): void => {
            const target = findWidgetTarget(
                history,
                widgetId,
                activeAssistantMessage?.id,
                widgetLookups
            );
            if (!target) {
                return;
            }

            unindexPersistedWidget(target.widget);
            target.message.widgets = target.message.widgets?.filter(
                (widget) => widget.widgetId !== widgetId
            );
            target.message.parts = target.message.parts.filter(
                (part) => !(part.type === 'widget' && part.widgetId === widgetId)
            );
        };

        const removePersistedWidgetByCallId = (callId: string): void => {
            const target = findWidgetTargetByCallId(
                history,
                callId,
                activeAssistantMessage?.id,
                widgetLookups
            );
            if (!target) {
                return;
            }

            const removedWidgetId = target.widget.widgetId;
            unindexPersistedWidget(target.widget);
            target.message.widgets = target.message.widgets?.filter(
                (widget) => widget.callId !== callId
            );
            target.message.parts = target.message.parts.filter(
                (part) => !(part.type === 'widget' && part.widgetId === removedWidgetId)
            );
        };

        for (const [entryIndex, entry] of entries.entries()) {
            if (entry.role === 'user') {
                const promptTurn = turnsByPromptId.get(entry.id);
                const inputSnapshot = inputSnapshotsByMessageId.get(entry.id);
                const turnSettings = turnSettingsByMessageId.get(entry.id);
                const content = getMessageText(entry.parts);
                const legacyRawText =
                    inputSnapshot?.text === undefined &&
                    (turnSettings?.operation === 'image' || turnSettings?.image)
                        ? withoutImageSettingsPrompt(content, turnSettings?.image ?? {})
                        : content;
                const user: UserMessageData = {
                    id: `user-${entry.id}`,
                    sourceMessageId: entry.id,
                    content,
                    attachments: entry.attachments?.length ? entry.attachments : undefined,
                    inputSnapshot: createInputHistorySnapshot({
                        text: inputSnapshot?.text ?? legacyRawText,
                        attachments: entry.attachments ?? [],
                        skills: inputSnapshot?.skills ?? [],
                        editorDoc: inputSnapshot?.editorDoc,
                        excludeFromHistory: inputSnapshot?.excludeFromHistory,
                    }),
                    ...(turnSettings?.operation ? { operation: turnSettings.operation } : {}),
                    ...(turnSettings?.image ? { image: turnSettings.image } : {}),
                    timestamp: parseDbDateTimestamp(entry.created_at),
                };
                // A new prompt is authoritative even when two turns share a timestamp.
                // Without a turn record, retain the legacy standalone-user boundary.
                const responseIndex = activeTurn?.response_message_id
                    ? entryIndexes.get(activeTurn.response_message_id)
                    : undefined;
                const isSteer =
                    !promptTurn &&
                    activeTurn &&
                    (entryIndex <= (responseIndex ?? -1) ||
                        user.timestamp <=
                            Math.max(
                                parseDbDateTimestamp(activeTurn.created_at) +
                                    turnDurationMs(activeTurn),
                                parseDbDateTimestamp(activeTurn.updated_at)
                            ));
                if (isSteer) {
                    ensureAssistantMessage(entry).parts.push({ ...user, type: 'user_message' });
                } else {
                    flushAssistantMessage();
                    activeTurn = promptTurn;
                    historyIndexByPersistedMessageId.set(entry.id, history.length);
                    history.push({ ...user, role: 'user', parts: [] });
                }
                continue;
            }

            const assistantMessage = ensureAssistantMessage(entry);

            if (entry.role === 'assistant') {
                appendAssistantOutput(assistantMessage, entry.parts, entry.images);
            } else if (entry.role === 'tool_call') {
                // 只渲染工具调用之前的正文；尾部的 text 是工具结果，不应当成正文。
                appendAssistantOutput(
                    assistantMessage,
                    splitToolCallRowParts(entry.parts).prose,
                    entry.images
                );
            }

            if (entry.role === 'tool_call' && entry.toolCalls?.length) {
                // 回退 text 没有 call id，只在恰好一个调用缺结果时回填，避免张冠李戴。
                const fallbackResult = splitToolCallRowParts(entry.parts)
                    .trailingResults.filter((part) => part.type === 'text')
                    .map((part) => part.content.trim())
                    .filter(Boolean)
                    .join('\n\n');
                const callsMissingResult = entry.toolCalls.filter(
                    (toolCall) => !toolCall.result?.trim()
                );
                const fallbackTarget =
                    fallbackResult && callsMissingResult.length === 1
                        ? callsMissingResult[0]
                        : null;

                for (const toolCall of entry.toolCalls) {
                    if (toolCall === fallbackTarget) {
                        toolCall.result = fallbackResult;
                    }

                    if (toolCall.namespacedName !== SHOW_WIDGET_TOOL_NAME) {
                        assistantMessage.parts.push(createToolCallPart(toolCall));
                    }

                    if (toolCall.namespacedName === SHOW_WIDGET_TOOL_NAME) {
                        const payload = buildPersistedShowWidgetPayload(toolCall);
                        if (toolCall.isError) {
                            removePersistedWidgetByCallId(toolCall.id);
                        } else if (payload?.mode === 'remove') {
                            removePersistedWidgetByWidgetId(payload.widgetId);
                        } else if (payload?.mode === 'render') {
                            upsertPersistedWidget(
                                assistantMessage,
                                payload,
                                parseDbDateTimestamp(entry.created_at)
                            );
                        }
                    }
                }
            }
        }

        flushAssistantMessage();
        return {
            history,
            historyIndexByPersistedMessageId,
        };
    }

    function createDerivedErrorMessage(turn: SessionTurnHistoryRow): SessionMessage {
        const content = tt('请求失败: {error}', {
            error: messages.displayError(turn.error_message ?? ''),
        });

        return {
            id: `turn-error-${turn.id}`,
            role: 'assistant',
            content,
            parts: [createTextPart(content)],
            timestamp: parseDbDateTimestamp(turn.updated_at || turn.created_at),
            isError: true,
        };
    }

    function createDerivedImageErrorMessage(
        turn: SessionTurnHistoryRow,
        statusText: string,
        imageGenerationCount?: number
    ): SessionMessage {
        return {
            id: `turn-image-error-${turn.id}`,
            role: 'assistant',
            content: '',
            parts: [],
            timestamp: parseDbDateTimestamp(turn.updated_at || turn.created_at),
            statusText,
            imageGeneration: 'generating',
            ...(imageGenerationCount !== undefined ? { imageGenerationCount } : {}),
            runStartedAt: parseDbDateTimestamp(turn.created_at),
            runDurationMs: turnDurationMs(turn),
            runStatus: 'failed',
        };
    }

    function createDerivedCancelledMessage(turn: SessionTurnHistoryRow): SessionMessage {
        const content = tt('请求已取消');

        return {
            id: `turn-cancelled-${turn.id}`,
            role: 'assistant',
            content,
            parts: [createTextPart(content)],
            timestamp: parseDbDateTimestamp(turn.updated_at || turn.created_at),
            isCancelled: true,
        };
    }

    function hasVisibleAssistantContent(message: SessionMessage): boolean {
        if (message.role !== 'assistant') {
            return false;
        }

        if (message.content.trim() || message.reasoning?.trim()) {
            return true;
        }

        return message.parts.some((part) => {
            if (part.type === 'text' || part.type === 'reasoning') {
                return !!part.content.trim();
            }

            return true;
        });
    }

    function attachStatusText(
        message: SessionMessage,
        statusText: string,
        allowEmpty = false
    ): boolean {
        if (!allowEmpty && !hasVisibleAssistantContent(message)) {
            return false;
        }

        message.statusText = message.statusText
            ? `${message.statusText}\n${statusText}`
            : statusText;
        return true;
    }

    function markToolCallsCancelled(
        message: SessionMessage,
        cancellationText = tt('请求已取消')
    ): void {
        if (message.role !== 'assistant') {
            return;
        }

        for (const toolCall of selectToolCalls(message)) {
            if (toolCall.status !== 'executing' && toolCall.status !== 'awaiting_approval') {
                continue;
            }

            toolCall.status = 'cancelled';
            toolCall.isError = false;
            toolCall.result = cancellationText;
            syncBuiltInToolCallPresentation(toolCall);
        }
    }

    function createDerivedRetryMessage(
        turnId: number,
        attempt: SessionTurnAttemptHistoryRow
    ): SessionMessage {
        const content = messages.retryText(attempt.attempt_index, attempt.max_retries);

        return {
            id: `turn-retry-${turnId}-${attempt.attempt_index}`,
            role: 'assistant',
            content,
            parts: [createTextPart(content)],
            timestamp: parseDbDateTimestamp(
                attempt.finished_at || attempt.updated_at || attempt.created_at
            ),
            isRetrying: true,
        };
    }

    function resolvePromptAnchorIndex(
        turn: SessionTurnHistoryRow,
        historyIndexByPersistedMessageId: Map<number, number>
    ): number | null {
        if (turn.prompt_message_id !== null) {
            const promptIndex = historyIndexByPersistedMessageId.get(turn.prompt_message_id);
            if (promptIndex !== undefined) {
                return promptIndex;
            }
        }

        return null;
    }

    /**
     * Restore the authoritative whole-turn duration, including final answer streaming.
     * Older rows without duration_ms fall back to the turn timestamps.
     */
    function turnDurationMs(turn: SessionTurnHistoryRow): number {
        const duration = turn.duration_ms;
        return typeof duration === 'number' && Number.isFinite(duration) && duration >= 0
            ? duration
            : Math.max(
                  0,
                  parseDbDateTimestamp(turn.updated_at) - parseDbDateTimestamp(turn.created_at)
              );
    }

    function attachTurnRunState(
        buildResult: SessionHistoryBuildResult,
        turns: SessionTurnHistoryRow[]
    ): void {
        for (const turn of turns) {
            const startedAt = parseDbDateTimestamp(turn.created_at);
            const durationMs = turnDurationMs(turn);
            const promptIndex = resolvePromptAnchorIndex(
                turn,
                buildResult.historyIndexByPersistedMessageId
            );
            const responseIndex =
                turn.response_message_id === null
                    ? undefined
                    : buildResult.historyIndexByPersistedMessageId.get(turn.response_message_id);
            const responseMessageIndex =
                buildResult.history[responseIndex ?? -1]?.role === 'assistant'
                    ? responseIndex
                    : undefined;
            const messageIndex =
                responseMessageIndex ?? (promptIndex === null ? undefined : promptIndex + 1);
            const message = buildResult.history[messageIndex ?? -1];
            if (message?.role !== 'assistant') continue;
            message.runStartedAt = startedAt;
            message.runStatus =
                turn.status === 'pending' || turn.status === 'streaming'
                    ? 'interrupted'
                    : turn.status;
            message.runDurationMs = durationMs;
        }
    }

    function resolveFailedRequestAnchorIndex(
        turn: SessionTurnHistoryRow,
        history: SessionMessage[],
        historyIndexByPersistedMessageId: Map<number, number>
    ): number {
        if (turn.response_message_id !== null) {
            const responseIndex = historyIndexByPersistedMessageId.get(turn.response_message_id);
            if (responseIndex !== undefined) {
                return responseIndex;
            }
        }

        const promptIndex = resolvePromptAnchorIndex(turn, historyIndexByPersistedMessageId);
        if (promptIndex !== null) {
            const trailingAssistant = history[promptIndex + 1];
            if (trailingAssistant?.role === 'assistant') {
                return promptIndex + 1;
            }

            return promptIndex;
        }

        return history.length - 1;
    }

    function resolveRetryAnchor(
        turn: SessionTurnHistoryRow,
        history: SessionMessage[],
        historyIndexByPersistedMessageId: Map<number, number>
    ): { position: 'before' | 'after'; anchorIndex: number } {
        if (turn.response_message_id !== null) {
            const responseIndex = historyIndexByPersistedMessageId.get(turn.response_message_id);
            if (responseIndex !== undefined) {
                return {
                    position: 'before',
                    anchorIndex: responseIndex,
                };
            }
        }

        const promptIndex = resolvePromptAnchorIndex(turn, historyIndexByPersistedMessageId);
        if (promptIndex !== null) {
            const trailingAssistant = history[promptIndex + 1];
            if (trailingAssistant?.role === 'assistant') {
                return {
                    position: 'before',
                    anchorIndex: promptIndex + 1,
                };
            }

            return {
                position: 'after',
                anchorIndex: promptIndex,
            };
        }

        return {
            position: 'after',
            anchorIndex: history.length - 1,
        };
    }

    function pushAnchoredMessage(
        collections: {
            leading: SessionMessage[];
            beforeByIndex: Map<number, SessionMessage[]>;
            afterByIndex: Map<number, SessionMessage[]>;
        },
        message: SessionMessage,
        position: 'before' | 'after',
        anchorIndex: number
    ): void {
        if (anchorIndex < 0) {
            collections.leading.push(message);
            return;
        }

        const targetCollection =
            position === 'before' ? collections.beforeByIndex : collections.afterByIndex;
        const anchoredMessages = targetCollection.get(anchorIndex) ?? [];
        anchoredMessages.push(message);
        targetCollection.set(anchorIndex, anchoredMessages);
    }

    function injectDerivedRequestStatuses(
        buildResult: SessionHistoryBuildResult,
        turns: SessionTurnHistoryRow[],
        attempts: SessionTurnAttemptHistoryRow[],
        turnImageSettingsById: Map<number, NonNullable<UserMessageData['image']>>
    ): SessionMessage[] {
        const attemptsByTurnId = new Map<number, SessionTurnAttemptHistoryRow[]>();
        for (const attempt of attempts) {
            const currentAttempts = attemptsByTurnId.get(attempt.turn_id) ?? [];
            currentAttempts.push(attempt);
            attemptsByTurnId.set(attempt.turn_id, currentAttempts);
        }

        const turnsWithDerivedStatuses = turns.filter((turn) => {
            const turnAttempts = attemptsByTurnId.get(turn.id) ?? [];
            return (
                turnAttempts.length > 1 ||
                (turn.status === 'failed' && !!turn.error_message?.trim()) ||
                turn.status === 'cancelled'
            );
        });

        if (turnsWithDerivedStatuses.length === 0) {
            return buildResult.history;
        }

        const collections = {
            leading: [] as SessionMessage[],
            beforeByIndex: new Map<number, SessionMessage[]>(),
            afterByIndex: new Map<number, SessionMessage[]>(),
        };

        for (const turn of turnsWithDerivedStatuses) {
            const turnAttempts = attemptsByTurnId.get(turn.id) ?? [];
            const retryAnchor = resolveRetryAnchor(
                turn,
                buildResult.history,
                buildResult.historyIndexByPersistedMessageId
            );
            turnAttempts.slice(0, -1).forEach((attempt) => {
                pushAnchoredMessage(
                    collections,
                    createDerivedRetryMessage(turn.id, attempt),
                    retryAnchor.position,
                    retryAnchor.anchorIndex
                );
            });

            if (turn.status === 'failed' && turn.error_message?.trim()) {
                const anchorIndex = resolveFailedRequestAnchorIndex(
                    turn,
                    buildResult.history,
                    buildResult.historyIndexByPersistedMessageId
                );
                const anchorMessage = buildResult.history[anchorIndex];
                const failureText = tt('请求失败: {error}', {
                    error: messages.displayError(turn.error_message),
                });
                const imageSettings = turnImageSettingsById.get(turn.id);
                if (imageSettings) {
                    if (anchorMessage?.role === 'assistant') {
                        anchorMessage.isStreaming = false;
                        anchorMessage.imageGeneration = 'generating';
                        if (imageSettings.count !== undefined) {
                            anchorMessage.imageGenerationCount = imageSettings.count;
                        }
                        anchorMessage.runStatus = 'failed';
                        attachStatusText(anchorMessage, failureText, true);
                    } else {
                        pushAnchoredMessage(
                            collections,
                            createDerivedImageErrorMessage(turn, failureText, imageSettings.count),
                            'after',
                            anchorIndex
                        );
                    }
                    continue;
                }
                if (anchorMessage && attachStatusText(anchorMessage, failureText)) {
                    continue;
                }

                pushAnchoredMessage(
                    collections,
                    createDerivedErrorMessage(turn),
                    'after',
                    anchorIndex
                );
            }

            if (turn.status === 'cancelled') {
                const anchorIndex = resolveFailedRequestAnchorIndex(
                    turn,
                    buildResult.history,
                    buildResult.historyIndexByPersistedMessageId
                );
                const anchorMessage = buildResult.history[anchorIndex];
                if (anchorMessage) {
                    markToolCallsCancelled(anchorMessage);
                }
                if (anchorMessage && attachStatusText(anchorMessage, tt('请求已取消'))) {
                    continue;
                }

                pushAnchoredMessage(
                    collections,
                    createDerivedCancelledMessage(turn),
                    'after',
                    anchorIndex
                );
            }
        }

        const history: SessionMessage[] = [...collections.leading];
        buildResult.history.forEach((message, index) => {
            const beforeMessages = collections.beforeByIndex.get(index);
            if (beforeMessages?.length) {
                history.push(...beforeMessages);
            }

            history.push(message);

            const afterMessages = collections.afterByIndex.get(index);
            if (afterMessages?.length) {
                history.push(...afterMessages);
            }
        });

        return history;
    }

    /**
     * 将持久化消息行恢复成 SearchView 可直接消费的对话历史。
     *
     * @param options 构建选项
     * @param options.messages 已排序的数据库消息行
     * @param options.turns 会话轮次历史
     * @param options.attempts 会话轮次尝试历史
     * @param options.resolveServerName 通过 serverId 解析 MCP 服务器名称
     * @returns 重建后的对话历史
     */
    async function buildSessionHistory(
        options: BuildSessionHistoryOptions
    ): Promise<SessionMessage[]> {
        const { messages, turns, attempts, resolveServerName } = options;
        const inputSnapshotsByMessageId = new Map<number, PromptInputSnapshot>();
        const turnSettingsByMessageId = new Map<
            number,
            { operation?: 'language' | 'image'; image?: UserMessageData['image'] }
        >();
        const turnImageSettingsById = new Map<number, NonNullable<UserMessageData['image']>>();
        for (const turn of turns) {
            try {
                const promptSnapshot = JSON.parse(turn.prompt_snapshot_json) as PromptSnapshot;
                if (promptSnapshot.operation === 'image' || promptSnapshot.image) {
                    turnImageSettingsById.set(turn.id, promptSnapshot.image ?? {});
                }
                if (turn.prompt_message_id !== null) {
                    inputSnapshotsByMessageId.set(turn.prompt_message_id, {
                        ...promptSnapshot.inputSnapshot,
                        skills: getPromptSnapshotInputSkills(promptSnapshot),
                    });
                    if (promptSnapshot.operation || promptSnapshot.image) {
                        turnSettingsByMessageId.set(turn.prompt_message_id, {
                            ...(promptSnapshot.operation
                                ? { operation: promptSnapshot.operation }
                                : {}),
                            ...(promptSnapshot.image ? { image: promptSnapshot.image } : {}),
                        });
                    }
                }
                for (const [messageId, input] of Object.entries(
                    promptSnapshot.messageInputSnapshots ?? {}
                )) {
                    const persistedMessageId = Number(messageId);
                    if (!Number.isSafeInteger(persistedMessageId) || persistedMessageId <= 0) {
                        continue;
                    }
                    try {
                        const inputSnapshot = createPromptInputSnapshot(input, {
                            includeText: input.text !== undefined,
                        });
                        if (inputSnapshot)
                            inputSnapshotsByMessageId.set(persistedMessageId, inputSnapshot);
                    } catch (error) {
                        log.error('[SessionHistory] Failed to read message input snapshot:', {
                            turnId: turn.id,
                            messageId,
                            errorType: error instanceof Error ? error.name : typeof error,
                        });
                    }
                }
            } catch (error) {
                log.error('[SessionHistory] Failed to parse prompt snapshot JSON:', error);
            }
        }

        const buildResult = convertEntriesToSessionHistory(
            await buildPersistedEntries(messages, resolveServerName),
            inputSnapshotsByMessageId,
            turnSettingsByMessageId,
            turns
        );
        attachTurnRunState(buildResult, turns);
        return injectDerivedRequestStatuses(buildResult, turns, attempts, turnImageSettingsById);
    }

    return Object.freeze({ build: buildSessionHistory });
}
