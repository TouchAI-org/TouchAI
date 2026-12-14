<template>
    <div class="bg-background-primary p-6 font-serif">
        <div class="mx-auto flex w-full flex-col gap-6" style="max-width: 1180px">
            <section v-if="mode === 'everything'">
                <p class="mb-2 text-xs text-text-tertiary">搜索窗口 · 空白</p>
                <div
                    class="search-view-container search-view-surface-card search-surface-elevated relative flex min-h-15 flex-col overflow-hidden border-0"
                    :style="{ width: `${windowWidth}px`, maxWidth: '100%' }"
                >
                    <SearchInputPreview />
                </div>
            </section>

            <section v-if="mode === 'everything'">
                <p class="mb-2 text-xs text-text-tertiary">搜索窗口 · 文件结果</p>
                <div
                    class="search-view-container search-view-surface-card search-surface-elevated relative flex min-h-15 flex-col overflow-hidden border-0"
                    :style="{ width: `${windowWidth}px`, maxWidth: '100%' }"
                >
                    <SearchInputPreview initial-query="touchai-visual-fixture" />
                </div>
            </section>

            <section v-if="mode === 'everything'">
                <p class="mb-2 text-xs text-text-tertiary">搜索窗口 · 技能结果</p>
                <div
                    class="search-view-container search-view-surface-card search-surface-elevated relative flex min-h-15 flex-col overflow-hidden border-0"
                    :style="{ width: `${windowWidth}px`, maxWidth: '100%' }"
                >
                    <SearchInputPreview initial-query="/" />
                </div>
            </section>

            <section data-testid="conversation-window-preview">
                <p v-if="mode === 'everything'" class="mb-2 text-xs text-text-tertiary">
                    主窗口 · 完整对话
                </p>
                <div
                    data-image-preview-surface
                    class="search-view-container search-view-surface-card search-surface-elevated relative flex min-h-15 flex-col overflow-hidden border-0"
                    :style="{
                        width: `${windowWidth}px`,
                        maxWidth: '100%',
                        height: mode === 'conversation' ? '660px' : undefined,
                    }"
                >
                    <div
                        data-tooltip-boundary="conversation"
                        class="isolate flex min-h-0 flex-1 flex-col"
                    >
                        <ConversationToolbar
                            is-pinned
                            :history-open="false"
                            :preview-open="previewOpen"
                            :start-dragging="noop"
                        />

                        <div
                            ref="conversationViewport"
                            data-scrollbar="hidden"
                            class="min-h-0 flex-1 overflow-y-auto px-6 pt-14 pb-10"
                        >
                            <UserMessage :message="userMessage" />

                            <div class="mt-5 flex flex-col gap-3">
                                <ReasoningBlock
                                    :content="reasoning"
                                    :is-streaming="false"
                                    :started-at="startedAt"
                                    :ended-at="endedAt"
                                />

                                <MarkdownContent :content="richMarkdown" />

                                <p v-if="sources[0]" class="text-reading leading-8">
                                    来源：
                                    <WebSearchCitation :source="sources[0]" />
                                </p>

                                <ToolCallItem :tool-call="completedTool" />
                                <ToolCallItem :tool-call="runningTool" />
                                <ToolCallItem :tool-call="errorTool" />
                                <ToolApprovalHistoryCard :approval="rejectedApproval" />
                                <BuiltInBashToolCallItem
                                    :tool-call="bashTool"
                                    verb-text="已执行"
                                    summary-text="pnpm --filter @touchai/desktop lint:check"
                                    duration-text="2s"
                                />
                                <StatusDivider icon="compress" label="上下文已压缩" />
                                <WebSearchSourcesCard
                                    :sources="sources"
                                    verb-text="已搜索"
                                    summary-text="主窗口设计系统"
                                    duration-text="1.4s"
                                    provider-name="Exa"
                                />

                                <div class="mt-1 flex items-center gap-1">
                                    <CopyButton
                                        appearance="message"
                                        :copy="previewCopy"
                                        copy-label="复制回复"
                                        copied-label="已复制"
                                        icon-class="size-3.5"
                                    />
                                    <ActionButton
                                        icon="refresh"
                                        :handler="noop"
                                        aria-label="重新生成"
                                    />
                                </div>
                            </div>
                        </div>
                    </div>
                    <div class="relative w-full">
                        <div
                            class="pointer-events-none absolute right-0 bottom-full left-0 flex h-20 items-end justify-center bg-linear-to-b from-transparent to-search-surface pb-4"
                        >
                            <Button
                                variant="floating"
                                size="icon-sm"
                                class="pointer-events-auto"
                                aria-label="Scroll to latest message"
                                @click="
                                    conversationViewport?.scrollTo({
                                        top: conversationViewport.scrollHeight,
                                        behavior: 'smooth',
                                    })
                                "
                            >
                                <AppIcon name="arrow-down" class="size-3.5" />
                            </Button>
                        </div>
                        <SearchInputPreview conversation />
                    </div>
                </div>
            </section>

            <section v-if="mode === 'everything'" data-testid="draft-attachments-preview">
                <p class="mb-2 text-xs text-text-tertiary">输入框 · 文件与图片附件</p>
                <div
                    data-image-preview-surface
                    class="search-view-container search-view-surface-card search-surface-elevated relative flex min-h-15 flex-col overflow-hidden border-0"
                    :style="{ width: `${windowWidth}px`, maxWidth: '100%' }"
                >
                    <SearchInputPreview
                        :initial-attachments="userMessage.attachments?.slice(0, 3)"
                    />
                </div>
            </section>

            <section v-if="mode === 'everything'">
                <p class="mb-2 text-xs text-text-tertiary">主窗口 · 输入框上方的文件小面板</p>
                <div
                    class="search-view-container search-view-surface-card search-surface-elevated relative flex min-h-15 flex-col overflow-hidden border-0"
                    :style="{ width: `${windowWidth}px`, maxWidth: '100%' }"
                >
                    <div
                        class="px-8 py-6 text-sm leading-8 text-text-secondary"
                        style="height: 140px"
                    >
                        卡片用淡暖色与正文区分，工具结果合并为一张卡，当前模型用整行底色标记。
                    </div>
                    <div class="flex justify-end px-9 pb-44">
                        <span
                            class="rounded-card bg-surface-active px-3 py-2 text-sm leading-7 text-text-primary"
                        >
                            把主窗口的卡片、代码块、标签和附件统一成一套。
                        </span>
                    </div>
                    <SearchInputPreview conversation initial-query="@touchai-visual-fixture" />
                </div>
            </section>

            <section v-if="mode === 'everything'">
                <p class="mb-2 text-xs text-text-tertiary">主窗口 · 输入框上方的技能小面板</p>
                <div
                    class="search-view-container search-view-surface-card search-surface-elevated relative flex min-h-15 flex-col overflow-hidden border-0"
                    :style="{ width: `${windowWidth}px`, maxWidth: '100%' }"
                >
                    <div
                        class="px-8 py-6 text-sm leading-8 text-text-secondary"
                        style="height: 140px"
                    >
                        选择技能后，标签会直接进入输入框；面板与文件搜索共用同一套行和表面。
                    </div>
                    <div class="flex justify-end px-9 pb-40">
                        <span
                            class="rounded-card bg-surface-active px-3 py-2 text-sm leading-7 text-text-primary"
                        >
                            用技能把这份材料整理成三条结论。
                        </span>
                    </div>
                    <SearchInputPreview conversation initial-query="/" />
                </div>
            </section>

            <section v-if="mode === 'everything'">
                <p class="mb-2 text-xs text-text-tertiary">主窗口 · 等待命令确认</p>
                <div
                    class="search-view-container search-view-surface-card search-surface-elevated relative flex flex-col justify-end overflow-hidden border-0"
                    :style="{ width: `${windowWidth}px`, height: '384px', maxWidth: '100%' }"
                >
                    <SearchInputPreview conversation>
                        <template #overlay>
                            <div
                                class="composer-overlay"
                                :style="{ maxHeight: `${requestMaxHeight}px` }"
                            >
                                <AskUserPanel floating :max-height="requestMaxHeight" />
                            </div>
                        </template>
                    </SearchInputPreview>
                </div>
            </section>

            <section v-if="mode === 'everything'" class="flex flex-wrap items-start gap-4">
                <div class="w-80 shrink-0">
                    <p class="mb-2 text-2xs font-semibold text-text-tertiary">会话历史</p>
                    <SessionHistoryPopover :data="historyData" />
                </div>
                <div class="w-80 shrink-0">
                    <p class="mb-2 text-2xs font-semibold text-text-tertiary">模型选择</p>
                    <ModelDropdownPopup :data="modelData" />
                </div>
            </section>
        </div>
    </div>
</template>

<script setup lang="ts">
    import ActionButton from '@components/ActionButton.vue';
    import AppIcon from '@components/AppIcon.vue';
    import MarkdownContent from '@components/MarkdownContent.vue';
    import { Button } from '@components/ui/button';
    import { CopyButton } from '@components/ui/copy-button';
    import StatusDivider from '@components/ui/status-divider/StatusDivider.vue';
    import { nextTick, provide, ref } from 'vue';

    import type { SessionMessage, ToolApprovalInfo, ToolCallInfo } from '@/app/api/agent/history';
    import { imagePreviewBoundaryKey } from '@/components/ui/image-preview/useImagePreview';
    import { SEARCH_IMAGE_PREVIEW_MIN_HEIGHT } from '@/config/searchWindow';
    import { setLocale } from '@/i18n';
    import { useAskUserStore } from '@/stores/askUser';
    import AskUserPanel from '@/views/SearchView/components/AskUser/AskUserPanel.vue';
    import BuiltInBashToolCallItem from '@/views/SearchView/components/ConversationPanel/components/BuiltInBashToolCallItem.vue';
    import ConversationToolbar from '@/views/SearchView/components/ConversationPanel/components/ConversationToolbar.vue';
    import ReasoningBlock from '@/views/SearchView/components/ConversationPanel/components/ReasoningBlock.vue';
    import ToolApprovalHistoryCard from '@/views/SearchView/components/ConversationPanel/components/ToolApprovalHistoryCard.vue';
    import ToolCallItem from '@/views/SearchView/components/ConversationPanel/components/ToolCallItem.vue';
    import UserMessage from '@/views/SearchView/components/ConversationPanel/components/UserMessage.vue';
    import WebSearchSourcesCard from '@/views/SearchView/components/ConversationPanel/components/WebSearchSourcesCard.vue';
    import ModelDropdownPopup from '@/views/SearchView/components/ModelDropdownPopup/index.vue';
    import SessionHistoryPopover from '@/views/SearchView/components/SessionHistoryPopover/index.vue';
    import WebSearchCitation from '@/views/SearchView/components/WebSearch/WebSearchCitation.vue';
    import { resolveAskUserMaxHeight } from '@/views/SearchView/searchSurfaceLayout';
    import type {
        ModelDropdownData,
        SessionHistoryData,
        SessionHistorySessionItem,
    } from '@/views/SearchView/types';

    import { previewModelItems } from './modelCatalog';
    import referenceImage from './photos/alpine-lake.jpg?url&no-inline';
    import secondImagePreview from './photos/forest.jpg?url&no-inline';
    import { providePreviewCapabilities } from './previewDeps';
    import SearchInputPreview from './SearchInputPreview.vue';

    const {
        mode = 'everything',
        windowWidth = 750,
        language = 'en-US',
    } = defineProps<{
        mode?: 'everything' | 'conversation';
        windowWidth?: number;
        language?: 'zh-CN' | 'en-US';
    }>();
    providePreviewCapabilities();
    setLocale(language);
    const requestMaxHeight = resolveAskUserMaxHeight(384, 60);
    const conversationViewport = ref<HTMLElement | null>(null);
    const previewSurface = ref<HTMLElement | null>(null);
    const previewControlsTarget = ref<HTMLElement | null>(null);
    const previewOpen = ref(false);
    let previousPreviewHeight = '';
    provide(imagePreviewBoundaryKey, {
        element: previewSurface,
        controlsTarget: previewControlsTarget,
        topInset: ref(48),
        prepare: async (trigger) => {
            previewOpen.value = true;
            previewSurface.value = trigger.closest<HTMLElement>('[data-image-preview-surface]');
            const surface = previewSurface.value;
            if (!surface) return;
            previousPreviewHeight = surface.style.height;
            // Browser fixtures emulate only the native height reservation; preview UI is shared.
            if (surface.clientHeight < SEARCH_IMAGE_PREVIEW_MIN_HEIGHT)
                surface.style.height = `${SEARCH_IMAGE_PREVIEW_MIN_HEIGHT}px`;
            await nextTick();
        },
        release: () => {
            previewOpen.value = false;
            if (previewSurface.value) previewSurface.value.style.height = previousPreviewHeight;
        },
    });

    const askUser = useAskUserStore();
    askUser.enqueueApproval(
        {
            callId: 'pending-bash',
            title: language === 'zh-CN' ? '运行终端命令' : 'Run a shell command',
            description:
                language === 'zh-CN'
                    ? '查看当前目录下的文件。'
                    : 'List the files in the current directory.',
            command: 'ls -la',
            riskLabel: 'Low risk',
            reason: 'Read-only command that only prints file names.',
            commandLabel: 'Command',
            approveLabel: language === 'zh-CN' ? '允许' : 'Allow',
            rejectLabel: language === 'zh-CN' ? '取消' : 'Cancel',
            enterHint: 'Enter to run',
            escHint: 'Esc to cancel',
            keyboardApproveDelayMs: 0,
        },
        () => {}
    );

    const startedAt = Date.now() - 14_200;
    const endedAt = startedAt + 4_600;

    const reasoning =
        '先把主窗口里重复出现的表面列出来：工具卡、Bash 卡、审批、代码块、来源卡各自写了一套边框和阴影。然后把这些取值收进 semantic token，最后由同一个面板组件渲染。';

    const richMarkdown = [
        '## 统一后的主窗口',
        '',
        '卡片、代码块、标签和附件现在共用一套 **表面与状态**。这是同一个回复里可能出现的全部内容。',
        '',
        '### 关键改动',
        '',
        '- 主窗口整体使用思源宋体',
        '- 卡片用淡暖色与正文区分，保留克制的发丝线',
        '- 工具结果合并为一张卡',
        '- 当前模型只剩整行底色',
        '- [x] 会话历史与模型选择共用行组件',
        '- [ ] 能力标签保留浅色区分',
        '',
        '1. 统一 token',
        '2. 统一组件',
        '3. 统一状态',
        '',
        '> 设计系统不是一份颜色表，而是一组不可协商的默认值。',
        '',
        '| 表面 | token | 用途 |',
        '| --- | --- | --- |',
        '| Card | `--color-card` | 工具、代码、附件 |',
        '| Row | `--color-row-*` | 会话、模型 |',
        '| Code | `--color-code-surface` | 参数与输出 |',
        '',
        '```ts',
        "const surfaces = ['card', 'popover', 'row'] as const;",
        "const hairline = '8%';",
        '',
        'export function surfaceOf(kind: (typeof surfaces)[number]) {',
        '    return `--color-${kind}`;',
        '}',
        '```',
        '',
        '```',
        'Markdown fence without a language',
        '```',
        '',
        '行内公式 $E = mc^2$ 与正文共用基线；下标 $x_i$、分数 $\\frac{a}{b}$ 和根式 $\\sqrt{x+1}$ 也保持自然对齐。',
        '',
        '块级公式：',
        '',
        '$$',
        '\\int_0^1 x^2\\,dx = \\frac{1}{3}',
        '$$',
        '',
        '---',
        '',
        '更多细节见 [设计系统文档](https://example.com/design-system)。',
        '',
        `![回复中的参考图](${referenceImage})`,
    ].join('\n');

    const userMessage: SessionMessage = {
        id: 'm-user',
        role: 'user',
        content: '把主窗口的卡片、代码块、标签和附件统一成一套，顺便看看这个参考图和规范。',
        attachments: [
            {
                id: 'a1',
                type: 'image',
                path: 'shot.png',
                originPath: 'shot.png',
                name: '主窗口.png',
                preview: referenceImage,
            },
            {
                id: 'a2',
                type: 'file',
                path: 'report.pdf',
                originPath: 'report.pdf',
                name: 'report.pdf',
                size: 2048,
                mimeType: 'application/pdf',
            },
            {
                id: 'a3',
                type: 'file',
                path: 'config.json',
                originPath: 'config.json',
                name: 'config.json',
                size: 512,
            },
            {
                id: 'a4',
                type: 'image',
                path: 'layout.png',
                originPath: 'layout.png',
                name: '布局.png',
                preview: secondImagePreview,
            },
            {
                id: 'a5',
                type: 'file',
                path: 'notes.txt',
                originPath: 'notes.txt',
                name: 'notes.txt',
                size: 128,
            },
            {
                id: 'a6',
                type: 'image',
                path: 'archived.png',
                originPath: 'archived.png',
                name: '归档.png',
            },
        ],
        parts: [],
        timestamp: Date.now(),
    };

    const completedTool: ToolCallInfo = {
        id: 'call-read',
        name: 'read_file',
        namespacedName: 'mcp__filesystem__read_file',
        source: 'mcp',
        serverName: 'filesystem',
        arguments: { path: 'apps/desktop/src/styles/tokens/semantic.css' },
        result: [
            ' 1  @theme {',
            ' 2      --color-card: var(--color-background);',
            ' 3      --color-hairline: rgba(74, 64, 57, 0.04);',
            ' 4  }',
        ].join('\n'),
        status: 'completed',
        durationMs: 184,
    };

    const runningTool: ToolCallInfo = {
        id: 'call-exec',
        name: 'run_command',
        namespacedName: 'mcp__shell__run_command',
        source: 'mcp',
        serverName: 'shell',
        arguments: { command: 'pnpm test:visual:components' },
        status: 'executing',
        startedAt: Date.now() - 2_000,
    };

    const errorTool: ToolCallInfo = {
        id: 'call-write',
        name: 'write_file',
        namespacedName: 'mcp__filesystem__write_file',
        source: 'mcp',
        serverName: 'filesystem',
        arguments: { path: 'src/styles/tokens/legacy.css' },
        result: 'ENOENT: no such file or directory, open legacy.css',
        isError: true,
        status: 'error',
        durationMs: 42,
    };

    const rejectedApproval: ToolApprovalInfo = {
        id: 'approval-1',
        callId: 'call-bash',
        status: 'rejected',
        title: '运行命令前需要确认',
        description: '该命令会删除 node_modules 并重新安装依赖。',
        command: 'rm -rf node_modules && pnpm install',
        riskLabel: '高',
        reason: '用户拒绝了此操作',
        commandLabel: '命令',
        approveLabel: '运行',
        rejectLabel: '取消',
        enterHint: 'Enter',
        escHint: 'Esc',
        keyboardApproveAt: 0,
        resolutionText: '你已拒绝执行这条命令',
    };

    const bashTool: ToolCallInfo = {
        id: 'call-bash',
        name: 'Bash',
        namespacedName: 'builtin__bash',
        source: 'builtin',
        sourceLabel: '内置工具',
        arguments: { command: 'pnpm --filter @touchai/desktop lint:check' },
        result: [
            'Shell: powershell',
            'Working directory: D:\\Project\\TouchAI',
            'Exit code: 0',
            'Duration: 1840ms',
            '',
            '> @touchai/desktop@1.2.2 lint:check',
            '> eslint .',
            '',
            '✓ 0 errors, 50 warnings',
        ].join('\n'),
        status: 'completed',
        durationMs: 1_840,
    };

    const sources = [
        {
            id: 's1',
            index: 1,
            title: 'Design tokens — a practical guide',
            url: 'https://example.com/design-tokens',
            snippet: '角色化 token 把颜色决策从组件里移走。',
            siteName: 'example.com',
        },
        {
            id: 's2',
            index: 2,
            title: 'shadcn-vue: theming and tokens',
            url: 'https://www.shadcn-vue.com/docs/theming',
            snippet: 'CSS variables as the theme boundary.',
            siteName: 'shadcn-vue',
        },
        {
            id: 's3',
            index: 3,
            title: 'Tailwind CSS v4 theme variables',
            url: 'https://tailwindcss.com/docs/theme',
            snippet: 'Utilities resolve to theme variables at runtime.',
            siteName: 'tailwindcss.com',
        },
    ];

    const modelData: ModelDropdownData = {
        permissionMode: 'ask',
        speedMode: 'standard',
        activeModelId: 'claude-sonnet-4-5',
        activeProviderId: 1,
        selectedModelId: 'gpt-5',
        selectedProviderId: 2,
        searchQuery: '',
        toggleShortcut: 'Ctrl+Shift+M',
        models: previewModelItems.map((model) => ({
            ...model,
            providerId: 2,
            providerName: 'Gateway',
        })),
    };

    const now = new Date('2026-11-13T10:24:00Z').toISOString();

    function session(
        id: number,
        title: string,
        preview: string,
        status: SessionHistorySessionItem['displayStatus']
    ): SessionHistorySessionItem {
        return {
            id,
            session_id: `sess-${id}`,
            title,
            model: 'claude-sonnet-4-5',
            provider_id: 1,
            last_message_preview: preview,
            last_message_at: now,
            message_count: 12,
            status_badge_dismissed_turn_id: null,
            pending_terminal_status: null,
            permission_mode: null,
            speed_mode: 'standard',
            pinned_at: null,
            archived_at: null,
            created_at: now,
            updated_at: now,
            displayStatus: status,
        };
    }

    const historyData: SessionHistoryData = {
        sessions: [
            session(1, '统一主窗口设计范式', '把工具卡、代码块和会话历史收进一套 token', 'running'),
            session(2, 'Design tokens audit', '卡片边框出现四种写法，需要统一', 'completed'),
            session(3, '修复会话历史高亮', '搜索命中改成共享 highlight 角色', 'failed'),
            session(4, '模型切换面板', '当前模型与默认模型的标签样式', null),
        ],
        activeSessionId: 1,
        searchQuery: '设计',
        isLoading: false,
        toggleShortcut: 'Ctrl+Shift+H',
    };

    async function noop() {
        // Preview only.
    }

    async function previewCopy() {
        return true;
    }
</script>
