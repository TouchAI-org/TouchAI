<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<template>
    <div class="flex justify-start">
        <div class="w-full break-words">
            <div class="text-reading leading-6.5">
                <!-- 正常 AI 消息 -->
                <template v-if="!isRequestStateMessage">
                    <div
                        v-if="showRunProcess || renderedPartsWithPending.length > 0"
                        class="grid gap-4"
                        data-assistant-message-parts
                    >
                        <RunProcessBlock
                            v-if="showRunProcess"
                            :is-streaming="isStreaming"
                            :can-collapse="canCollapseRun"
                            :is-answer-streaming="isAnswerStreaming"
                            :status-text="isStreaming ? message.statusText : undefined"
                            :started-at="runTiming.startedAt"
                            :ended-at="runTiming.endedAt"
                            :duration-ms="runTiming.durationMs"
                            :timestamp="message.timestamp"
                        >
                            <div
                                v-for="group in runGroups"
                                :key="group.key"
                                class="min-w-0"
                                data-message-part
                            >
                                <AssistantMessagePart
                                    :parts="group.parts"
                                    :is-streaming="isStreaming"
                                    :gallery="imageAssets"
                                    @retry-image="handleRegenerate"
                                />
                            </div>
                        </RunProcessBlock>
                        <div
                            v-for="group in tailGroups"
                            :key="group.key"
                            class="min-w-0"
                            data-message-part
                        >
                            <AssistantMessagePart
                                :parts="group.parts"
                                :is-streaming="isStreaming"
                                :gallery="imageAssets"
                                @retry-image="handleRegenerate"
                            />
                        </div>
                        <LoadingDots
                            v-if="waitingForResponse"
                            :label="t('assistant.waitingForReply')"
                        />
                    </div>

                    <div
                        v-if="message.statusText && !message.isStreaming && !hasPendingImage"
                        class="mt-3 font-serif text-sm leading-relaxed text-message-muted"
                    >
                        {{ message.statusText }}
                    </div>
                </template>

                <p v-else class="mt-5 mb-2 font-serif text-compact leading-6 text-text-tertiary">
                    {{ message.content }}
                </p>

                <!--
                    Reserve the action row height during image generation so the arriving
                    picture does not shift when the actions appear. A text answer has no
                    such jump, and reserving there opened a gap under the loading dots.
                -->
                <div
                    v-if="showMessageActions || message.imageGeneration || hasPendingImage"
                    class="mt-3 flex min-h-7 items-center gap-1"
                    data-message-actions
                >
                    <template v-if="showMessageActions">
                        <CopyButton
                            v-if="message.content"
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
                    </template>
                </div>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
    import ActionButton from '@components/ActionButton.vue';
    import { CopyButton } from '@components/ui/copy-button';
    import LoadingDots from '@components/ui/loading-dots/LoadingDots.vue';
    import { computed, onMounted, provide, ref, watch } from 'vue';

    import type { SessionMessage } from '@/app/api/agent/history';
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
    const imageAssets = computed(() =>
        props.message.parts.flatMap((part) => (part.type === 'image' ? [part.asset] : []))
    );

    const emit = defineEmits<{
        regenerate: [messageId: string];
        answerPhaseChange: [messageId: string, reading: boolean];
    }>();

    const privacy = usePrivacyStore();
    const askUser = useAskUserStore();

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
    function renderParts(
        source: SessionMessage['parts'],
        firstImageIndex = 0
    ): RenderedMessagePart[] {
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
        let imageIndex = firstImageIndex;
        for (const part of source) {
            if (part.type === 'user_message') {
                parts.push({ ...part, key: `user:${part.sourceMessageId ?? part.id}` });
                continue;
            }
            if (part.type === 'miniapp') {
                parts.push({ ...part, key: `miniapp:${part.id}` });
                continue;
            }
            if (part.type === 'context_compaction') {
                parts.push({ ...part, key: `compaction:${part.id}` });
                continue;
            }
            if (part.type === 'image') {
                const galleryIndex = imageIndex++;
                parts.push({ ...part, key: `image:${galleryIndex}`, galleryIndex });
                continue;
            }
            if (part.type === 'reasoning') {
                if (!part.content.trim()) continue;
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
                        presentation: part.presentation,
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

    type ImagePart = Extract<RenderedMessagePart, { type: 'image' }>;
    const renderedParts = computed<RenderedMessagePart[]>(() => renderParts(props.message.parts));
    const actualImageCount = computed(
        () => props.message.parts.filter((part) => part.type === 'image').length
    );
    const pendingImageParts = computed<ImagePart[]>(() => {
        const generation = props.message.imageGeneration;
        if (!generation) return [];
        const statusText =
            props.message.runStatus === 'cancelled' || props.message.runStatus === 'interrupted'
                ? t('imageGeneration.cancelled')
                : props.message.statusText;
        if (!props.message.isStreaming) {
            return actualImageCount.value === 0
                ? [
                      {
                          key: 'image:pending:error',
                          type: 'image',
                          status: 'error',
                          statusText,
                      },
                  ]
                : [];
        }
        const expected = Math.max(actualImageCount.value, props.message.imageGenerationCount ?? 1);
        return Array.from({ length: expected - actualImageCount.value }, (_, index) => ({
            key: `image:${actualImageCount.value + index}`,
            type: 'image',
            status: generation,
            statusText,
        }));
    });
    const renderedPartsWithPending = computed<RenderedMessagePart[]>(() => [
        ...renderedParts.value,
        ...pendingImageParts.value,
    ]);
    const hasPendingImage = computed(() => pendingImageParts.value.length > 0);
    interface MessagePartGroup {
        key: string;
        parts: RenderedMessagePart[];
    }
    function groupParts(parts: RenderedMessagePart[]): MessagePartGroup[] {
        const groups: MessagePartGroup[] = [];
        for (const part of parts) {
            const previous = groups[groups.length - 1];
            if (part.type === 'image' && previous?.parts[0]?.type === 'image') {
                previous.parts.push(part);
                continue;
            }
            groups.push({ key: part.key, parts: [part] });
        }
        return groups;
    }
    const canWaitForResponse = computed(
        () =>
            Boolean(props.message.isStreaming) &&
            !props.message.imageGeneration &&
            (!props.message.runStatus || props.message.runStatus === 'running') &&
            !isRequestStateMessage.value &&
            !props.message.statusText &&
            !askUser.current &&
            !props.message.approvals?.some((approval) => approval.status === 'pending') &&
            !props.message.parts.some(
                (part) => part.type === 'tool_call' && part.toolCall.status === 'awaiting_approval'
            ) &&
            !renderedParts.value.some(
                (part) =>
                    (part.type === 'reasoning' && part.isStreaming) ||
                    (part.type === 'tool_call' && part.toolCall.status === 'executing') ||
                    (part.type === 'context_compaction' && part.state === 'compacting')
            )
    );
    const latestTextPart = computed(() => {
        const parts = props.message.parts;
        for (let index = parts.length - 1; index >= 0; index -= 1) {
            const part = parts[index];
            if (part?.type === 'user_message') continue;
            return part?.type === 'text' ? part : undefined;
        }
        return undefined;
    });
    const waitingForResponse = ref(false);
    watch(
        [
            canWaitForResponse,
            () => props.message.id,
            () => latestTextPart.value?.id,
            () => latestTextPart.value?.content,
        ],
        ([canWait, , , content], _, onCleanup) => {
            waitingForResponse.value = canWait && !content?.trim();
            if (!canWait || waitingForResponse.value) return;

            // Text parts carry no live end flag. Only delay the idle indicator,
            // never the text: ordinary chunk gaps must not flash the dots.
            const timer = setTimeout(() => {
                waitingForResponse.value = true;
            }, 1_000);
            onCleanup(() => clearTimeout(timer));
        },
        { immediate: true }
    );

    const runSplit = computed(() => splitAssistantRun(props.message.parts));
    const runSections = computed(() => {
        const split = runSplit.value;
        const run = renderParts(split.run);
        if (!hasRunActivity(run)) {
            return { run: [], tail: renderedPartsWithPending.value };
        }
        const tail = [
            ...renderParts(split.tail, run.filter((part) => part.type === 'image').length),
            ...pendingImageParts.value,
        ];
        const tailHasVisibleContent = tail.some(
            (part) => part.type !== 'text' || part.content.trim().length > 0
        );
        if (
            !tailHasVisibleContent &&
            !props.message.isStreaming &&
            props.message.runStatus === 'completed' &&
            !run.some((part) => part.type === 'tool_call' || part.type === 'user_message')
        ) {
            return { run: [], tail: renderedPartsWithPending.value };
        }
        return { run, tail };
    });
    const runGroups = computed(() => groupParts(runSections.value.run));
    const tailGroups = computed(() => groupParts(runSections.value.tail));
    const showRunProcess = computed(
        () =>
            (Boolean(props.message.isStreaming) && !props.message.imageGeneration) ||
            runSections.value.run.length > 0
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
        const tail = runSplit.value.tail;
        for (let index = tail.length - 1; index >= 0; index -= 1) {
            const part = tail[index];
            if (part?.type === 'text' && /\S/.test(part.content)) return part;
        }
        return undefined;
    });
    const isReadingStreamingAnswer = computed(
        () =>
            isStreaming.value &&
            !isRequestStateMessage.value &&
            !props.message.statusText &&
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
    const isReadingAnswer = computed(
        () =>
            isReadingStreamingAnswer.value ||
            (!isStreaming.value &&
                props.message.runStatus === 'completed' &&
                (Boolean(answerTextPart.value) ||
                    runSplit.value.tail.some((part) => part.type === 'image')))
    );
    const isAnswerStreaming = computed(
        () => isReadingStreamingAnswer.value && runSections.value.run.length > 0
    );
    const canCollapseRun = computed(() =>
        isStreaming.value ? isAnswerStreaming.value : props.message.runStatus === 'completed'
    );
    watch(isReadingAnswer, (reading) => {
        if (isRequestStateMessage.value) return;
        // A text block ending is not turn completion. Preserve reading through final delivery.
        if (reading || isStreaming.value) {
            emit('answerPhaseChange', props.message.id, reading);
        }
    });
    onMounted(() => {
        if (isReadingStreamingAnswer.value) emit('answerPhaseChange', props.message.id, true);
    });
    const showMessageActions = computed(() => {
        return !props.message.isStreaming && !isRequestStateMessage.value && !hasPendingImage.value;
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
