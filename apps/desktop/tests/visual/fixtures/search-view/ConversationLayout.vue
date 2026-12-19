<script setup lang="ts">
    import { HoverCardRoot, HoverCardTrigger } from 'reka-ui';
    import { computed, ref, watch } from 'vue';

    import {
        createReasoningPart,
        createTextPart,
        createToolCallPart,
        type SessionMessage,
    } from '@/app/api/agent/history';
    import {
        DEFAULT_PRIVACY_FILTER_SETTINGS,
        type PrivacyReviewAnnotation,
    } from '@/app/api/privacy';
    import { Button } from '@/components/ui/button';
    import { NumberInput } from '@/components/ui/input';
    import { HoverTooltipContent, Tooltip } from '@/components/ui/tooltip';
    import { CONVERSATION_FONT_SIZE } from '@/config/conversationFontSize';
    import { setLocale } from '@/i18n';
    import { useAskUserStore } from '@/stores/askUser';
    import { useSettingsStore } from '@/stores/settings';
    import AskUserPanel from '@/views/SearchView/components/AskUser/AskUserPanel.vue';
    import ConversationPanel from '@/views/SearchView/components/ConversationPanel/index.vue';
    import { resolveAskUserMaxHeight } from '@/views/SearchView/searchSurfaceLayout';

    import { providePreviewCapabilities } from './previewDeps';
    import SearchInputPreview from './SearchInputPreview.vue';

    const props = defineProps<{
        width?: number;
        short?: boolean;
        waiting?: boolean;
        streamingCode?: boolean;
        privacy?: boolean;
        tooltipFixtures?: boolean;
        previousTurns?: number;
        automaticScroll?: boolean;
        finalPhase?: 'declared' | 'unmarked';
        request?: 'approval' | 'questions';
    }>();
    const protectedText = '请联系 ada@example.test';
    const annotation: PrivacyReviewAnnotation = {
        messageId: 1,
        textHash: '',
        start: 4,
        end: protectedText.length,
        original: 'ada@example.test',
        placeholder: '{{EMAIL_0000000000000001}}',
        kind: 'email',
        rule: { id: 'email' },
    };
    providePreviewCapabilities(
        props.privacy || props.streamingCode
            ? {
                  getPrivacyFilterSettings: () => ({
                      ...DEFAULT_PRIVACY_FILTER_SETTINGS,
                      enabled: true,
                  }),
                  selectPrivacyAnnotations: (_id, text) =>
                      text === protectedText ? [annotation] : [],
                  selectRestoredPrivacyAnnotations: (partId, text) => {
                      const start = text.indexOf(annotation.original);
                      if (start < 0) return [];
                      return [
                          {
                              ...annotation,
                              messageId: `reply:${partId}`,
                              start,
                              end: start + annotation.original.length,
                          },
                      ];
                  },
              }
            : {}
    );
    setLocale('zh-CN');
    const devicePixel = `${1 / window.devicePixelRatio}px`;
    const requestMaxHeight = resolveAskUserMaxHeight(660, 60);
    const askUser = useAskUserStore();
    function openRequest() {
        if (props.request === 'approval') {
            askUser.enqueueApproval(
                {
                    callId: 'layout-approval',
                    title: '运行终端命令',
                    description: '查看当前项目中的文件。',
                    command: 'ls -la',
                    riskLabel: '',
                    reason: '',
                    commandLabel: '',
                    approveLabel: '',
                    rejectLabel: '',
                    enterHint: '',
                    escHint: '',
                },
                () => undefined
            );
        } else {
            askUser.enqueueQuestion(
                [
                    {
                        header: '材料整理',
                        question: '希望怎样整理这份材料？',
                        options: [
                            { label: '提炼要点', description: '保留核心结论和关键数字' },
                            { label: '列出待办', description: '整理成可执行的清单' },
                            { label: '整理引用', description: '保留原文链接' },
                        ],
                    },
                ],
                () => undefined
            );
        }
    }

    const reply = [
        '我是 TouchAI，一个运行在你本机上的桌面 AI 助手。',
        '',
        '可以帮你读取文件、整理资料，以及编写和检查代码。',
        '',
        '```ts',
        `const description = '${'Read, search and organise your local files. '.repeat(6)}';`,
        '```',
        '',
        ...Array.from({ length: 8 }, () => '查找资料、整理要点，并保留可以回溯的来源。\n'),
    ].join('\n');
    const messages: SessionMessage[] = [
        {
            id: 'user-1',
            role: 'user',
            content: props.privacy ? protectedText : '你能干什么',
            parts: [],
            timestamp: 1,
        },
        {
            id: 'assistant-1',
            role: 'assistant',
            content: reply,
            parts: [createTextPart(reply)],
            timestamp: 2,
        },
        { id: 'user-2', role: 'user', content: '请继续介绍', parts: [], timestamp: 3 },
        {
            id: 'assistant-2',
            role: 'assistant',
            content: reply,
            parts: [createTextPart(reply)],
            timestamp: 4,
        },
    ];
    const shortMessages: SessionMessage[] = [
        messages[0]!,
        {
            ...messages[1]!,
            content: '可以帮你读取文件、整理资料，以及编写和检查代码。',
            parts: [createTextPart('可以帮你读取文件、整理资料，以及编写和检查代码。')],
        },
    ];
    const noop = async () => {};
    const fontSize = ref<number>(CONVERSATION_FONT_SIZE.default);
    watch(fontSize, (size) => {
        useSettingsStore().settings.conversationFontSize = size;
    });
    const firstReply = ref(
        props.streamingCode
            ? 'Reading example\n\n```ts\nconsole.log(42);\nconsole.log("done");'
            : ''
    );
    function appendStreamingCode() {
        firstReply.value += '\nconsole.log("streamed");';
    }
    const streamingCodeFinished = ref(false);
    const followUp = ref<'idle' | 'waiting' | 'answered'>('idle');
    const replyStage = ref<'idle' | 'working' | 'resuming' | 'answering' | 'finished'>('idle');
    const resumedWork = ref(false);
    const replyStartedAt = ref(Date.now());
    function startWork() {
        replyStartedAt.value = Date.now();
        resumedWork.value = false;
        replyStage.value = 'working';
    }
    function resumeWork() {
        resumedWork.value = true;
        replyStage.value = 'resuming';
    }
    const answerOpening = 'The beginning of this reply.';
    const paragraphs = (text: string) =>
        Array.from({ length: 30 }, (_, index) => `${index + 1}: ${text}`).join('\n\n');
    const searches = Array.from({ length: 4 }, (_, index) =>
        createToolCallPart({
            id: `search-${index}`,
            name: 'web_search',
            namespacedName: 'web_search',
            source: 'builtin',
            arguments: { query: `Check source ${index + 1}` },
            status: 'completed',
            structuredPayload: {
                kind: 'web_search_sources',
                query: `Check source ${index + 1}`,
                provider: 'exa',
                status: 'done',
                sources: Array.from({ length: 3 }, (_, source) => ({
                    id: `source-${index}-${source}`,
                    index: source + 1,
                    title: `Reference ${index + 1}.${source + 1}`,
                    url: `https://example.test/source/${index}/${source}`,
                })),
            },
        })
    );
    const visibleMessages = computed<SessionMessage[]>(() => {
        if (props.previousTurns) {
            const turns = Array.from({ length: props.previousTurns }, (_, index) => [
                { ...shortMessages[0]!, id: `question-${index}` },
                { ...shortMessages[1]!, id: `answer-${index}` },
            ]).flat();
            if (followUp.value !== 'idle') {
                const content = followUp.value === 'answered' ? 'Next answer' : '';
                turns.push(
                    { ...shortMessages[0]!, id: 'follow-up' },
                    {
                        ...shortMessages[1]!,
                        id: 'next-answer',
                        content,
                        isStreaming: true,
                        parts: content ? [createTextPart(content)] : [],
                    }
                );
            }
            if (replyStage.value !== 'idle') {
                const working = replyStage.value === 'working' || replyStage.value === 'resuming';
                const finished = replyStage.value === 'finished';
                const content = working
                    ? ''
                    : finished
                      ? `${answerOpening}\n\n${paragraphs('Details for the reader.')}`
                      : answerOpening;
                turns.push(
                    { ...shortMessages[0]!, id: 'live-question' },
                    {
                        ...shortMessages[1]!,
                        id: finished ? 'saved-reply' : 'live-reply',
                        content,
                        timestamp: replyStartedAt.value,
                        isStreaming: !finished,
                        runStatus: finished ? 'completed' : 'running',
                        parts: [
                            ...searches,
                            createReasoningPart(
                                paragraphs('Working through the request.'),
                                replyStage.value === 'working'
                            ),
                            ...(resumedWork.value
                                ? [
                                      createTextPart('I will verify one more source.'),
                                      createToolCallPart({
                                          id: 'resumed-search',
                                          name: 'web_search',
                                          namespacedName: 'web_search',
                                          source: 'builtin',
                                          arguments: { query: 'Verify the answer' },
                                          status: working ? 'executing' : 'completed',
                                      }),
                                  ]
                                : []),
                            ...(content
                                ? [
                                      createTextPart(
                                          content,
                                          props.finalPhase === 'unmarked'
                                              ? undefined
                                              : 'final_answer'
                                      ),
                                  ]
                                : []),
                        ],
                    }
                );
            }
            return turns;
        }
        if (!props.waiting) return props.short ? shortMessages : messages;
        const parts = firstReply.value ? [createTextPart(firstReply.value)] : [];
        if (props.streamingCode) {
            parts.unshift(
                createTextPart(['```json', `"${annotation.original}"`, '```'].join('\n'))
            );
        }
        return [
            { ...messages[0]!, content: 'tauri可以跑WASM吗' },
            {
                ...messages[1]!,
                content: parts.map((part) => part.content).join(''),
                parts,
                isStreaming: !streamingCodeFinished.value,
            },
        ];
    });
</script>

<template>
    <div class="p-6">
        <div
            data-testid="conversation-layout"
            class="search-view-container search-view-surface-card search-surface-elevated relative flex flex-col overflow-hidden border-0"
            :style="{
                width: `${width ?? 750}px`,
                '--search-surface-device-pixel': devicePixel,
                height: waiting ? 'auto' : '660px',
                maxWidth: '100%',
            }"
        >
            <div class="search-view-surface-clip relative flex min-h-0 w-full flex-1 flex-col">
                <div data-testid="conversation-panel-host" class="relative isolate min-h-0 flex-1">
                    <div
                        data-tooltip-conversation-boundary
                        aria-hidden="true"
                        class="pointer-events-none absolute inset-x-0 top-12 bottom-0"
                    />
                    <div v-if="tooltipFixtures" class="pointer-events-none absolute inset-0 z-200">
                        <Tooltip as-child text="会话顶部提示">
                            <Button
                                data-testid="conversation-top-tooltip-trigger"
                                class="pointer-events-auto absolute top-14 left-1/2 -translate-x-1/2"
                                size="sm"
                            >
                                Top
                            </Button>
                        </Tooltip>
                        <HoverCardRoot :open-delay="0" :close-delay="0">
                            <HoverCardTrigger as-child>
                                <Button
                                    data-testid="conversation-source-tooltip-trigger"
                                    class="pointer-events-auto absolute bottom-2 left-1/2 -translate-x-1/2"
                                    size="sm"
                                >
                                    Source
                                </Button>
                            </HoverCardTrigger>
                            <HoverTooltipContent side="bottom" align="center">
                                <span data-testid="conversation-source-tooltip-content">
                                    来源预览内容
                                </span>
                            </HoverTooltipContent>
                        </HoverCardRoot>
                    </div>
                    <ConversationPanel
                        :messages="visibleMessages"
                        :is-loading="
                            Boolean(waiting) ||
                            followUp !== 'idle' ||
                            replyStage === 'working' ||
                            replyStage === 'resuming' ||
                            replyStage === 'answering'
                        "
                        :error="null"
                        :is-pinned="false"
                        :history-open="false"
                        :start-dragging="noop"
                    />
                </div>
                <SearchInputPreview conversation>
                    <template #overlay>
                        <Tooltip v-if="tooltipFixtures" as-child text="输入区提示">
                            <Button
                                data-testid="composer-tooltip-trigger"
                                class="absolute top-2 right-12 z-200"
                                size="sm"
                            >
                                Composer
                            </Button>
                        </Tooltip>
                        <div
                            v-if="askUser.current"
                            class="composer-overlay"
                            :style="{ maxHeight: `${requestMaxHeight}px` }"
                        >
                            <AskUserPanel floating :max-height="requestMaxHeight" />
                        </div>
                    </template>
                </SearchInputPreview>
            </div>
        </div>
        <Button v-if="request" class="mt-4" @click="openRequest">显示请求</Button>
        <NumberInput
            v-if="streamingCode"
            id="conversation-font-size"
            v-model="fontSize"
            unit="px"
            :min="CONVERSATION_FONT_SIZE.min"
            :max="CONVERSATION_FONT_SIZE.max"
        />
        <Button
            v-if="streamingCode"
            data-testid="append-streaming-code"
            class="mt-2"
            @click="appendStreamingCode"
        >
            Append streamed code
        </Button>
        <Button
            v-if="streamingCode"
            data-testid="finish-streaming-code"
            class="mt-2"
            @click="streamingCodeFinished = true"
        >
            Finish stream
        </Button>
        <Button v-else-if="waiting" class="mt-4" @click="firstReply = '可以。'">
            显示首行回复
        </Button>
        <template v-if="automaticScroll">
            <Button @click="startWork">Start work</Button>
            <Button @click="replyStage = 'answering'">Start final reply</Button>
            <Button @click="resumeWork">Resume work</Button>
            <Button @click="replyStage = 'finished'">Finish reply</Button>
        </template>
        <template v-else-if="previousTurns">
            <Button @click="followUp = 'waiting'">Send follow-up</Button>
            <Button @click="followUp = 'answered'">Receive first token</Button>
        </template>
    </div>
</template>
