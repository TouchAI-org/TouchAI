<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<template>
    <div
        class="flex justify-start"
        :class="message.isStreaming || isRequestStateMessage ? 'mb-0' : 'mb-4'"
    >
        <div class="w-full break-words">
            <div class="text-reading leading-[1.8]">
                <!-- 正常 AI 消息 -->
                <template v-if="!isRequestStateMessage">
                    <div
                        v-if="showRunProcess || renderedParts.length > 0"
                        class="assistant-message-parts"
                    >
                        <RunProcessBlock
                            v-if="showRunProcess"
                            :is-streaming="isStreaming"
                            :is-completed="message.runStatus === 'completed'"
                            :is-answer-streaming="isAnswerStreaming"
                            :started-at="runTiming.startedAt"
                            :ended-at="runTiming.endedAt"
                            :duration-ms="runTiming.durationMs"
                            :timestamp="message.timestamp"
                        >
                            <div
                                v-for="part in runSections.run"
                                :key="part.key"
                                class="min-w-0"
                                data-message-part
                            >
                                <AssistantMessagePart :part="part" :is-streaming="isStreaming" />
                            </div>
                        </RunProcessBlock>
                        <div
                            v-for="part in runSections.tail"
                            :key="part.key"
                            class="min-w-0"
                            data-message-part
                        >
                            <AssistantMessagePart :part="part" :is-streaming="isStreaming" />
                        </div>
                    </div>

                    <div
                        v-if="message.statusText && !message.isStreaming"
                        class="mt-3 font-serif text-sm leading-[1.6] text-message-muted"
                    >
                        {{ message.statusText }}
                    </div>
                </template>

                <div
                    v-if="isRequestStateMessage || (message.isStreaming && !askUserStore.current)"
                    class="flex items-center gap-2 font-serif text-compact leading-6 text-text-tertiary"
                    :class="[
                        waitingForFirstPart ? 'mb-4 min-h-0' : 'mt-5 mb-2 min-h-6',
                        { invisible: isCompacting && !isRequestStateMessage },
                    ]"
                    :aria-hidden="(isCompacting && !isRequestStateMessage) || undefined"
                    data-request-status
                >
                    <span v-if="isRequestStateMessage">{{ message.content }}</span>
                    <span v-else-if="message.statusText">{{ message.statusText }}</span>
                    <template v-else>
                        <div class="flex shrink-0 items-center gap-1">
                            <span class="dot"></span>
                            <span class="dot"></span>
                            <span class="dot"></span>
                        </div>
                        <span class="request-status-text">{{ requestStatusText }}</span>
                    </template>
                </div>

                <div v-if="showMessageActions" class="mt-3 flex items-center gap-1">
                    <CopyButton
                        appearance="message"
                        :copy="handleCopy"
                        :copy-label="t('assistant.action.copyMessage')"
                        :copied-label="t('common.copied')"
                        icon-class="size-3.5"
                    />
                    <ActionButton
                        icon="refresh"
                        :handler="handleRegenerate"
                        :aria-label="t('assistant.action.regenerateResponse')"
                    />
                </div>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
    import ActionButton from '@components/ActionButton.vue';
    import { CopyButton } from '@components/ui/copy-button';
    import { computed, provide } from 'vue';

    import type { SessionMessage, ToolCallInfo } from '@/app/api/agent/history';
    import { useProductAnalyticsApi } from '@/app/api/analytics/product';
    import { log } from '@/app/api/diagnostics';
    import type { WebSearchSource } from '@/app/api/tools/results';
    import { SHOW_WIDGET_TOOL_NAME } from '@/app/api/tools/widgets';
    import { writeClipboardText } from '@/app/api/windows/clipboard';
    import { notify } from '@/app/api/windows/notifications';
    import { t } from '@/i18n';
    import { useAskUserStore } from '@/stores/askUser';
    import { usePrivacyStore } from '@/stores/privacy';
    import {
        normalizeCitationUrl,
        normalizeWrappedCitations,
        WEB_SEARCH_CITATIONS_KEY,
        type WebSearchCitationRegistry,
    } from '@/views/SearchView/components/WebSearch/citations';

    import AssistantMessagePart from './AssistantMessagePart.vue';
    import type { RenderedMessagePart } from './messageParts';
    import { hasRunActivity, measureRunTiming, splitAssistantRun } from './runProcess';
    import RunProcessBlock from './RunProcessBlock.vue';
    const { runResultAction } = useProductAnalyticsApi();

    interface Props {
        message: SessionMessage;
    }

    const props = defineProps<Props>();

    const emit = defineEmits<{
        regenerate: [messageId: string];
    }>();

    const askUserStore = useAskUserStore();
    const privacy = usePrivacyStore();
    const isCompacting = computed(() =>
        props.message.parts.some(
            (part) => part.type === 'context_compaction' && part.state === 'compacting'
        )
    );
    function normalizeRequestStatusValue(value: unknown): string {
        return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
    }

    const requestStatusText = computed(() => {
        let runningToolCall: ToolCallInfo | undefined;

        for (const part of props.message.parts) {
            if (
                part.type === 'tool_call' &&
                (part.toolCall.status === 'executing' ||
                    part.toolCall.status === 'awaiting_approval')
            ) {
                runningToolCall = part.toolCall;
            }
        }

        if (runningToolCall?.status === 'awaiting_approval') {
            return t('conversation.toolCall.waitingUserApproval');
        }

        if (runningToolCall?.status === 'executing') {
            const command = normalizeRequestStatusValue(runningToolCall.arguments?.command);
            if (command) {
                return t('assistant.requestStatus.runningCommand', { command });
            }

            const toolName =
                normalizeRequestStatusValue(runningToolCall.name) ||
                normalizeRequestStatusValue(runningToolCall.namespacedName) ||
                t('conversation.toolCall.unnamed');

            return t('assistant.requestStatus.usingTool', { tool: toolName });
        }

        const isReasoning = props.message.parts.some(
            (part) => part.type === 'reasoning' && part.isStreaming
        );
        if (isReasoning) {
            return t('assistant.reasoning.thinking');
        }

        return t(
            props.message.parts.length > 0
                ? 'assistant.requestStatus.generatingReply'
                : 'assistant.requestStatus.waitingModel'
        );
    });

    const isRequestStateMessage = computed(() => {
        return !!(props.message.isCancelled || props.message.isRetrying || props.message.isError);
    });

    /**
     * 把本消息里所有 WebSearch 来源按 URL 汇总成一张查找表。
     *
     * 一条 assistant 消息可能包含多轮搜索，按 URL 去重后供行内引用反查。
     * 这里不分配序号：chip 本身不显示数字（来源卡片的序号是单次搜索内的），
     * 两套序号容易对不上。
     */
    const citationIndex = computed(() => {
        const byUrl = new Map<string, WebSearchSource>();

        for (const part of props.message.parts) {
            if (part.type !== 'tool_call') continue;
            const payload = part.toolCall.structuredPayload;
            if (!payload || payload.kind !== 'web_search_sources') continue;

            for (const source of payload.sources) {
                const key = normalizeCitationUrl(source.url);
                if (!key || byUrl.has(key)) continue;
                byUrl.set(key, source);
            }
        }

        return byUrl;
    });

    // provide 要在 setup 期间调用，但查找必须实时读 computed，
    // 否则流式新增的搜索结果会被锁死在初始快照里。
    provide<WebSearchCitationRegistry>(WEB_SEARCH_CITATIONS_KEY, {
        findByUrl: (url) => citationIndex.value.get(normalizeCitationUrl(url)),
    });

    /**
     * 模型常常把来源写成「（[标题](url)）。」或「。([标题](url))」。
     * 只改命中本次搜索来源的链接，不碰普通括号引用。
     */
    function normalizeContent(content: string): string {
        const index = citationIndex.value;
        return normalizeWrappedCitations(content, (url) => index.has(url));
    }
    function renderParts(source: SessionMessage['parts']): RenderedMessagePart[] {
        const approvalMap = new Map(
            (props.message.approvals ?? []).map((approval) => [approval.callId, approval])
        );
        const widgetMap = new Map(
            (props.message.widgets ?? []).map((widget) => [widget.widgetId, widget])
        );
        const parts: RenderedMessagePart[] = [];
        const widgetBackedToolCallIds = new Set(
            (props.message.widgets ?? []).map((widget) => widget.callId)
        );
        // Replay allocates new prose IDs. Keep each block's place within its reply;
        // tools, widgets and approvals already have identities shared with history.
        let textIndex = 0;
        let reasoningIndex = 0;
        for (const part of source) {
            if (part.type === 'context_compaction') {
                parts.push({ ...part, key: `compaction:${part.id}` });
                continue;
            }
            if (part.type === 'reasoning') {
                parts.push({
                    ...part,
                    key: `reasoning:${reasoningIndex++}`,
                    isStreaming: !!props.message.isStreaming && part.isStreaming,
                });
                continue;
            }
            if (part.type === 'text') {
                if (part.content) {
                    parts.push({
                        key: `text:${textIndex++}`,
                        type: 'text',
                        content: normalizeContent(part.content),
                        privacyAnnotations: privacy.privacyFilterSettings.enabled
                            ? privacy
                                  .selectRestoredPrivacyAnnotations(part.id, part.content)
                                  .map((annotation) => {
                                      const start = normalizeContent(
                                          part.content.slice(0, annotation.start)
                                      ).length;
                                      return {
                                          ...annotation,
                                          start,
                                          end: start + annotation.original.length,
                                      };
                                  })
                            : [],
                    });
                }
                continue;
            }

            if (part.type === 'tool_call') {
                const toolCall = part.toolCall;
                const shouldHideToolCall =
                    toolCall.namespacedName === SHOW_WIDGET_TOOL_NAME ||
                    widgetBackedToolCallIds.has(toolCall.id);
                if (!shouldHideToolCall) {
                    parts.push({
                        key: `tool:${toolCall.id}`,
                        type: 'tool_call',
                        toolCall,
                    });
                }
                continue;
            }

            if (part.type === 'widget') {
                const widget = widgetMap.get(part.widgetId);
                if (widget) {
                    parts.push({
                        key: `widget:${widget.widgetId}`,
                        type: 'widget',
                        widget,
                    });
                }
                continue;
            }

            if (part.type !== 'approval') continue;
            const approval = approvalMap.get(part.callId);
            if (approval) {
                parts.push({
                    key: `approval:${approval.callId}`,
                    type: 'approval',
                    approval,
                });
            }
        }

        return parts;
    }

    const renderedParts = computed<RenderedMessagePart[]>(() => renderParts(props.message.parts));

    const runSections = computed(() => {
        const split = splitAssistantRun(props.message.parts);
        const run = renderParts(split.run);
        const tail = renderParts(split.tail);
        if (!hasRunActivity(run)) {
            return { run: [], tail: renderedParts.value };
        }
        const tailHasVisibleContent = tail.some(
            (part) => part.type !== 'text' || part.content.trim().length > 0
        );
        if (
            !tailHasVisibleContent &&
            !props.message.isStreaming &&
            props.message.runStatus === 'completed' &&
            !run.some((part) => part.type === 'tool_call')
        ) {
            return { run: [], tail: renderedParts.value };
        }
        return { run, tail };
    });
    const showRunProcess = computed(
        () => Boolean(props.message.isStreaming) || runSections.value.run.length > 0
    );
    const runTiming = computed(() => {
        const timing = measureRunTiming(runSections.value.run);
        return {
            startedAt: props.message.runStartedAt ?? props.message.timestamp,
            endedAt: timing.endedAt,
            durationMs: props.message.runDurationMs,
        };
    });
    const isStreaming = computed(() => Boolean(props.message.isStreaming));
    const answerTextPart = computed(() => {
        const tail = splitAssistantRun(props.message.parts).tail;
        return [...tail]
            .reverse()
            .find(
                (part): part is Extract<SessionMessage['parts'][number], { type: 'text' }> =>
                    part.type === 'text' && part.content.trim().length > 0
            );
    });
    const isAnswerStreaming = computed(
        () =>
            isStreaming.value &&
            !props.message.statusText &&
            runSections.value.run.length > 0 &&
            answerTextPart.value?.phase === 'final_answer' &&
            !props.message.parts.some(
                (part) =>
                    (part.type === 'reasoning' && part.isStreaming) ||
                    (part.type === 'tool_call' &&
                        (part.toolCall.status === 'executing' ||
                            part.toolCall.status === 'awaiting_approval')) ||
                    (part.type === 'context_compaction' && part.state === 'compacting')
            ) &&
            !props.message.approvals?.some((approval) => approval.status === 'pending')
    );
    const waitingForFirstPart = computed(
        () =>
            props.message.isStreaming &&
            !isRequestStateMessage.value &&
            !props.message.statusText &&
            renderedParts.value.length === 0
    );
    const showMessageActions = computed(() => {
        return !props.message.isStreaming && !isRequestStateMessage.value;
    });

    async function handleCopy(): Promise<boolean> {
        try {
            await runResultAction('copy_answer', () => writeClipboardText(props.message.content));
            return true;
        } catch (error) {
            log.error('[AssistantMessage] Failed to copy:', error);
            notify({ title: 'TouchAI', body: t('common.copyFailed') });
            return false;
        }
    }

    function handleRegenerate() {
        emit('regenerate', props.message.id);
    }
</script>

<style scoped>
    .assistant-message-parts {
        display: grid;
        gap: calc(var(--spacing) * 4);
    }

    .dot {
        width: 3px;
        height: 3px;
        border-radius: 50%;
        background-color: var(--color-message-muted);
        animation: pulse var(--motion-status-cycle) infinite var(--ease-in-out);
    }

    .dot:nth-child(1) {
        animation-delay: var(--motion-status-delay-1);
    }

    .dot:nth-child(2) {
        animation-delay: var(--motion-status-delay-2);
    }

    @keyframes pulse {
        0%,
        80%,
        100% {
            opacity: 0.3;
            transform: scale(0.8);
        }
        40% {
            opacity: 1;
            transform: scale(1);
        }
    }

    .request-status-text {
        font-size: 12px;
        font-weight: 600;
        font-family: var(--font-serif);
        color: var(--color-message-muted);
        min-width: 0;
        max-width: 100%;
        white-space: normal;
        overflow-wrap: anywhere;
        line-height: 1.45;
        opacity: 0.7;
        display: -webkit-box;
        overflow: hidden;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 2;
    }
</style>
