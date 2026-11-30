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
                                :key="part.id"
                                class="min-w-0"
                                data-message-part
                            >
                                <AssistantMessagePart :part="part" :is-streaming="isStreaming" />
                            </div>
                        </RunProcessBlock>
                        <div
                            v-for="part in runSections.tail"
                            :key="part.id"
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
                        waitingForFirstPart ? 'mb-6 min-h-0' : 'mt-5 mb-2 min-h-6',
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
                        <Transition name="tip-fade" mode="out-in">
                            <span v-if="tipVisible" :key="currentTipIndex" class="loading-tip">
                                {{ currentTip }}
                            </span>
                        </Transition>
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
    import { useMotion } from '@composables/useMotion';
    import { computed, onMounted, onUnmounted, provide, ref, watch } from 'vue';

    import type { SessionMessage } from '@/app/api/agent/history';
    import { useProductAnalyticsApi } from '@/app/api/analytics/product';
    import { log } from '@/app/api/diagnostics';
    import type { WebSearchSource } from '@/app/api/tools/results';
    import { SHOW_WIDGET_TOOL_NAME } from '@/app/api/tools/widgets';
    import { writeClipboardText } from '@/app/api/windows/clipboard';
    import { notify } from '@/app/api/windows/notifications';
    import { type MessageKey, t } from '@/i18n';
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

    type LoadingTipKey = Extract<MessageKey, `assistant.loadingTip.${string}`>;

    const TIPS: LoadingTipKey[] = [
        'assistant.loadingTip.newLine',
        'assistant.loadingTip.switchModel',
        'assistant.loadingTip.history',
        'assistant.loadingTip.alwaysOnTop',
        'assistant.loadingTip.newSession',
        'assistant.loadingTip.historyButton',
        'assistant.loadingTip.copy',
        'assistant.loadingTip.regenerate',
    ];
    const DEFAULT_LOADING_TIP_KEY = 'assistant.loadingTip.newLine' satisfies LoadingTipKey;

    // UI 层记忆：跨流式会话保持轮播进度，确保提示均等曝光
    const lastTipIndex = ref(0);

    const currentTipIndex = ref(0);
    const tipVisible = ref(false);
    const currentTip = computed(() => t(TIPS[currentTipIndex.value] ?? DEFAULT_LOADING_TIP_KEY));

    const askUserStore = useAskUserStore();
    const privacy = usePrivacyStore();
    const isCompacting = computed(() =>
        props.message.parts.some(
            (part) => part.type === 'context_compaction' && part.state === 'compacting'
        )
    );
    const { windowVisible } = useMotion();

    let tipTimer: ReturnType<typeof setInterval> | null = null;
    let tipDelayTimer: ReturnType<typeof setTimeout> | null = null;

    function isDocumentHidden(): boolean {
        return !windowVisible.value || document.visibilityState === 'hidden';
    }

    function startTipRotation() {
        stopTipRotation();
        const len = TIPS.length;
        if (len <= 1) return;
        // 窗口隐藏时不轮播：用户看不到 tip，定时器只会白占主线程。
        if (isDocumentHidden()) return;
        // 20 秒延迟后才显示 tip
        tipDelayTimer = setTimeout(() => {
            tipVisible.value = true;
            currentTipIndex.value = lastTipIndex.value % len;
            tipTimer = setInterval(() => {
                currentTipIndex.value = (currentTipIndex.value + 1) % len;
            }, 5000);
        }, 20000);
    }

    function stopTipRotation() {
        if (tipDelayTimer !== null) {
            clearTimeout(tipDelayTimer);
            tipDelayTimer = null;
        }
        if (tipTimer !== null) {
            clearInterval(tipTimer);
            tipTimer = null;
        }
        tipVisible.value = false;
        lastTipIndex.value = currentTipIndex.value;
    }

    function handleVisibilityChange() {
        if (!props.message.isStreaming || isCompacting.value || props.message.statusText) {
            return;
        }

        if (isDocumentHidden()) {
            stopTipRotation();
            return;
        }

        startTipRotation();
    }

    watch(windowVisible, handleVisibilityChange);

    // 跟随 streaming 状态启停轮播（组件生命周期可能跨多次请求）；重试状态占用同一行时不轮播
    watch(
        () => props.message.isStreaming && !isCompacting.value && !props.message.statusText,
        (streaming) => {
            if (streaming) {
                startTipRotation();
            } else {
                stopTipRotation();
            }
        },
        { immediate: true }
    );

    onMounted(() => {
        document.addEventListener('visibilitychange', handleVisibilityChange);
    });

    onUnmounted(() => {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
        stopTipRotation();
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

        for (const part of source) {
            if (part.type === 'context_compaction') {
                parts.push(part);
                continue;
            }
            if (part.type === 'reasoning') {
                parts.push({
                    ...part,
                    isStreaming: !!props.message.isStreaming && part.isStreaming,
                });
                continue;
            }
            if (part.type === 'text') {
                if (part.content) {
                    parts.push({
                        id: part.id,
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
                        id: part.id,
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
                        id: part.id,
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
                    id: part.id,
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
            notify({ title: 'TouchAI', body: t('notification.copy.copiedToClipboard') });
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

    .loading-tip {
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
        transition: opacity var(--duration-fast) var(--ease-smooth-out);
    }

    .tip-fade-enter-active {
        transition: opacity var(--duration-fast) var(--ease-smooth-out);
    }
    .tip-fade-leave-active {
        transition: opacity var(--duration-fast) var(--ease-smooth-out);
    }
    .tip-fade-enter-from,
    .tip-fade-leave-to {
        opacity: 0;
    }
    .tip-fade-enter-to,
    .tip-fade-leave-from {
        opacity: 0.6;
    }
</style>
