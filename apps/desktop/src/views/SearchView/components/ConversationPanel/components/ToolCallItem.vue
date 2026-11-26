<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<template>
    <BuiltInBashToolCallItem
        v-if="builtinCardComponent"
        :tool-call="toolCall"
        :verb-text="builtinVerbText"
        :summary-text="builtinSummaryText"
        :duration-text="builtinDurationText"
    />
    <div v-else-if="webSearchState" :class="rootClass" @mousedown="handleMouseDown">
        <WebSearchSourcesCard
            :sources="webSearchState.sources"
            :searching="webSearchState.searching"
            :verb-text="builtinVerbText"
            :summary-text="builtinSummaryText"
            :duration-text="builtinDurationText"
            :provider-name="webSearchProviderName"
            :is-summary-payload="isBuiltinSummaryPayload"
        />
    </div>
    <div v-else :class="rootClass" @mousedown="handleMouseDown">
        <template v-if="isBuiltinTool">
            <div class="tool-call-log-line">
                <span
                    v-if="isBrowserBuiltinTool || isComputerUseBuiltinTool"
                    class="tool-call-log-icon"
                >
                    <AppIcon
                        :name="isComputerUseBuiltinTool ? 'cursor' : 'globe'"
                        class="h-3.5 w-3.5"
                    />
                </span>
                <span v-if="isComputerUseBuiltinTool" class="tool-call-log-content">
                    {{ ` ${builtinVerbText}` }}
                </span>
                <span v-else-if="!isBrowserBuiltinTool" class="tool-call-log-verb">
                    {{ builtinVerbText }}
                </span>
                <span
                    v-if="activatedSkillName"
                    data-slot="tool-call-activated-skill"
                    class="tool-call-log-content ml-1 inline-flex max-w-full items-baseline gap-1 align-baseline text-sm"
                >
                    <AppIcon
                        name="skill"
                        class="h-3.5 w-3.5 shrink-0 self-center"
                        aria-hidden="true"
                    />
                    <span class="min-w-0 break-words" data-no-i18n="true" translate="no">
                        {{ activatedSkillName }}
                    </span>
                </span>
                <span
                    v-else-if="builtinSummaryText"
                    class="tool-call-log-content"
                    :data-no-i18n="isBuiltinSummaryPayload ? 'true' : undefined"
                    :translate="isBuiltinSummaryPayload ? 'no' : undefined"
                >
                    {{ ` ${builtinSummaryText}` }}
                </span>
                <span
                    v-if="builtinDurationText"
                    class="tool-call-log-duration"
                    data-no-i18n="true"
                    translate="no"
                >
                    {{ ` (${builtinDurationText})` }}
                </span>
            </div>
        </template>

        <template v-else>
            <ToolPanel
                title=""
                icon="wrench"
                :expanded="isExpanded"
                :status-text="statusText"
                :tone="statusTone"
                :pulse="statusType === 'running'"
                :duration="toolCall.durationMs ? `${toolCall.durationMs}ms` : ''"
                toggle-class="tool-call-toggle"
                flush
                @update:expanded="isExpanded = $event"
            >
                <template #title>
                    <span
                        :data-no-i18n="isToolDisplayNamePayload ? 'true' : undefined"
                        :translate="isToolDisplayNamePayload ? 'no' : undefined"
                        v-text="toolDisplayName"
                    ></span>
                </template>
                <template #meta>
                    <StatusPill
                        v-if="toolBadgeLabel"
                        tone="neutral"
                        appearance="text"
                        class="tool-call-server shrink-0"
                        :data-no-i18n="isToolBadgePayload ? 'true' : undefined"
                        :translate="isToolBadgePayload ? 'no' : undefined"
                    >
                        {{ toolBadgeLabel }}
                    </StatusPill>
                </template>
                <template #body>
                    <CodeBlock variant="flush">
                        <CodeSurface
                            variant="plain"
                            scrollable
                            :text="argumentsText"
                            class="tool-call-terminal-args"
                            data-no-i18n="true"
                            translate="no"
                        />
                        <CodeSurface
                            v-if="isResultPayload"
                            variant="plain"
                            scrollable
                            class="tool-call-terminal-output"
                            data-no-i18n="true"
                            translate="no"
                            :text="resultText"
                        />
                        <p v-else class="tool-call-terminal-status">{{ resultText }}</p>
                    </CodeBlock>
                </template>
            </ToolPanel>
        </template>
    </div>
</template>

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { CodeBlock } from '@components/ui/code-block';
    import { CodeSurface } from '@components/ui/code-surface';
    import { StatusPill } from '@components/ui/status-pill';
    import { ToolPanel } from '@components/ui/tool-panel';
    import type { Component } from 'vue';
    import { computed, ref } from 'vue';

    import type { ToolCallInfo } from '@/app/api/agent/history';
    import { SEARCH_PROVIDER_METADATA, type SearchProviderId } from '@/app/api/tools/catalog';
    import { buildComputerUsePresentation } from '@/app/api/tools/results';
    import { t } from '@/i18n';
    import { formatSearchSummary } from '@/views/SearchView/components/WebSearch/summary';

    import BuiltInBashToolCallItem from './BuiltInBashToolCallItem.vue';
    import WebSearchSourcesCard from './WebSearchSourcesCard.vue';

    const BUILTIN_ROOT_CLASS =
        'tool-call-log-wrapper paragraph-node touchai-markdown touchai-markdown--default';
    const BUILTIN_CARD_COMPONENTS: Record<string, Component> = {
        bash: BuiltInBashToolCallItem,
    };
    const WEB_SEARCH_TOOL_TOKEN = 'websearch';

    interface Props {
        toolCall: ToolCallInfo;
    }

    const props = defineProps<Props>();

    const isExpanded = ref(false);
    const isBuiltinTool = computed(() => {
        return (
            props.toolCall.source === 'builtin' || props.toolCall.sourceLabel?.trim() === '内置工具'
        );
    });
    const builtinToolToken = computed(() => {
        return (
            normalizeToolToken(props.toolCall.namespacedName) ||
            normalizeToolToken(props.toolCall.name)
        );
    });
    const builtinCardComponent = computed(() => {
        if (!isBuiltinTool.value) {
            return null;
        }

        return BUILTIN_CARD_COMPONENTS[builtinToolToken.value] ?? null;
    });
    const activatedSkillName = computed(() => {
        if (!isBuiltinTool.value || builtinToolToken.value !== 'activateskill') return null;
        const args = props.toolCall.arguments;
        if (typeof args?.name === 'string' && args.name.trim()) return args.name.trim();
        if (typeof args?.path !== 'string') return null;
        const segments = args.path.replace(/\\/g, '/').split('/').filter(Boolean);
        return segments.length > 1 ? segments[segments.length - 2] : null;
    });
    /**
     * WebSearch 的渲染状态。
     *
     * 搜索进行中（还没有结构化载荷）也要渲染，否则内容到位前轨道是空的；
     * 旧会话既没有载荷也不在运行，就退回通用日志行。
     */
    const webSearchPayload = computed(() => {
        if (!isBuiltinTool.value || builtinToolToken.value !== WEB_SEARCH_TOOL_TOKEN) {
            return null;
        }

        const payload = props.toolCall.structuredPayload;
        return payload && payload.kind === 'web_search_sources' ? payload : null;
    });
    const webSearchState = computed(() => {
        // 先确认是 web_search 本身：否则任何内置工具在 executing 状态
        // 都会命中下面的 searching 分支，被误渲染成搜索骨架卡。
        if (!isBuiltinTool.value || builtinToolToken.value !== WEB_SEARCH_TOOL_TOKEN) {
            return null;
        }

        const payload = webSearchPayload.value;
        const sources = payload?.sources ?? [];
        const searching =
            props.toolCall.status === 'executing' || props.toolCall.status === 'awaiting_approval';

        if (sources.length === 0 && !searching) {
            return null;
        }

        return { sources, searching };
    });
    /** 搜索引擎展示名；单独渲染成标签，不再拼在语义文本里。 */
    const webSearchProviderName = computed(() => {
        const provider = webSearchPayload.value?.provider;
        if (!provider) {
            return null;
        }

        return SEARCH_PROVIDER_METADATA[provider as SearchProviderId]?.sourceName ?? provider;
    });
    const isBrowserBuiltinTool = computed(() => builtinToolToken.value.startsWith('browser'));
    const isComputerUseBuiltinTool = computed(() => builtinToolToken.value === 'computeruse');
    const computerUsePresentation = computed(() =>
        isComputerUseBuiltinTool.value
            ? buildComputerUsePresentation(props.toolCall.arguments ?? {}, props.toolCall.status)
            : null
    );
    const rootClass = computed(() => {
        if (isBuiltinTool.value) {
            return BUILTIN_ROOT_CLASS;
        }

        return 'w-full';
    });
    const toolDisplayName = computed(() => {
        const trimmed = props.toolCall.name?.trim();
        if (trimmed) {
            return trimmed;
        }

        const namespaced = props.toolCall.namespacedName?.trim();
        if (namespaced) {
            return namespaced;
        }

        return t('conversation.toolCall.unnamed');
    });
    const isToolDisplayNamePayload = computed(() => {
        return Boolean(props.toolCall.name?.trim() || props.toolCall.namespacedName?.trim());
    });
    const toolBadgeLabel = computed(() => {
        if (props.toolCall.serverName) {
            return props.toolCall.serverName;
        }

        if (props.toolCall.sourceLabel === '内置工具') {
            return t('conversation.toolCall.builtInBadge');
        }

        if (props.toolCall.sourceLabel === 'MCP 工具') {
            return t('conversation.toolCall.mcpBadge');
        }

        return props.toolCall.sourceLabel || null;
    });
    const isToolBadgePayload = computed(() => {
        if (props.toolCall.serverName) {
            return true;
        }

        return Boolean(
            props.toolCall.sourceLabel &&
            props.toolCall.sourceLabel !== '内置工具' &&
            props.toolCall.sourceLabel !== 'MCP 工具'
        );
    });
    const argumentsText = computed(() => {
        return formatJson(props.toolCall.arguments ?? {});
    });
    const statusType = computed<'running' | 'error' | 'completed' | 'rejected' | 'cancelled'>(
        () => {
            if (
                props.toolCall.status === 'executing' ||
                props.toolCall.status === 'awaiting_approval'
            ) {
                return 'running';
            }

            if (props.toolCall.status === 'error') {
                return 'error';
            }

            if (props.toolCall.status === 'rejected') {
                return 'rejected';
            }

            if (props.toolCall.status === 'cancelled') {
                return 'cancelled';
            }

            return 'completed';
        }
    );
    /**
     * Outcome to the shared status tone. Rejected is a warning rather than an
     * error: the tool did nothing, which is the point of the recorded card.
     */
    const statusTone = computed<'running' | 'success' | 'warning' | 'danger' | 'neutral'>(() => {
        switch (statusType.value) {
            case 'running':
                return 'running';
            case 'completed':
                return 'success';
            case 'rejected':
                return 'warning';
            case 'cancelled':
                return 'neutral';
            default:
                return 'danger';
        }
    });
    const statusText = computed(() => {
        return getToolStatusText(props.toolCall.status, statusType.value);
    });
    const fallbackBuiltinVerbText = computed(() => {
        if (props.toolCall.status === 'awaiting_approval') {
            return t('conversation.toolCall.waitingApproval');
        }

        if (props.toolCall.status === 'executing') {
            return t('conversation.toolCall.processing');
        }

        if (props.toolCall.status === 'error') {
            return t('conversation.toolCall.processFailed');
        }

        if (props.toolCall.status === 'rejected') {
            return t('common.rejected');
        }

        if (props.toolCall.status === 'cancelled') {
            return t('common.cancelled');
        }

        return t('conversation.toolCall.processed');
    });
    const builtinVerbText = computed(() => {
        return (
            computerUsePresentation.value?.verb ||
            props.toolCall.builtinPresentation?.verb ||
            fallbackBuiltinVerbText.value
        );
    });
    const builtinSummaryText = computed(() => {
        const summary = computerUsePresentation.value
            ? (computerUsePresentation.value.content ?? '')
            : props.toolCall.builtinPresentation?.content?.trim() || toolDisplayName.value;
        if (
            !isBuiltinTool.value ||
            builtinToolToken.value !== WEB_SEARCH_TOOL_TOKEN ||
            summary === props.toolCall.arguments?.query ||
            summary === props.toolCall.arguments?.description
        )
            return summary;
        return formatSearchSummary(summary, webSearchProviderName.value);
    });
    const isBuiltinSummaryPayload = computed(() => {
        return Boolean(
            props.toolCall.builtinPresentation?.content?.trim() || isToolDisplayNamePayload.value
        );
    });
    const builtinDurationText = computed(() => formatDurationLabel(props.toolCall.durationMs));
    const resultText = computed(() => {
        if (props.toolCall.status === 'executing') {
            return t('conversation.toolCall.executing');
        }

        if (props.toolCall.status === 'awaiting_approval') {
            return t('conversation.toolCall.waitingUserApproval');
        }

        const raw = props.toolCall.result?.trim();
        if (raw) {
            return raw;
        }

        if (props.toolCall.status === 'error') {
            return t('conversation.toolCall.noErrorOutput');
        }

        if (props.toolCall.status === 'rejected') {
            return t('conversation.toolCall.userRejected');
        }

        if (props.toolCall.status === 'cancelled') {
            return t('common.requestCancelled');
        }

        return t('conversation.toolCall.noOutput');
    });
    const isResultPayload = computed(() => {
        return Boolean(props.toolCall.result?.trim());
    });

    function formatJson(value: unknown): string {
        try {
            return JSON.stringify(value, null, 2);
        } catch {
            return String(value);
        }
    }

    function normalizeToolToken(value?: string): string {
        return (
            value
                ?.trim()
                .toLowerCase()
                .replace(/^builtin__/, '')
                .replace(/[\s_-]+/g, '') || ''
        );
    }

    function getToolStatusText(
        status: ToolCallInfo['status'],
        statusTypeValue: 'running' | 'error' | 'completed' | 'rejected' | 'cancelled'
    ): string {
        if (status === 'awaiting_approval') {
            return t('conversation.toolCall.waitingApproval');
        }

        if (statusTypeValue === 'running') {
            return t('common.running');
        }

        if (statusTypeValue === 'error') {
            return t('common.failed');
        }

        if (statusTypeValue === 'rejected') {
            return t('common.rejected');
        }

        if (statusTypeValue === 'cancelled') {
            return t('common.cancelled');
        }

        return t('common.done');
    }

    function formatDurationLabel(durationMs?: number): string | null {
        if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0) {
            return null;
        }

        if (durationMs < 1000) {
            return `${Math.round(durationMs)}ms`;
        }

        const totalSeconds = Math.round(durationMs / 1000);
        if (totalSeconds < 60) {
            return `${totalSeconds}s`;
        }

        const minutes = Math.floor(totalSeconds / 60);
        const seconds = totalSeconds % 60;
        if (seconds === 0) {
            return `${minutes}m`;
        }

        return `${minutes}m ${seconds}s`;
    }

    function handleMouseDown(event: MouseEvent) {
        if (isBuiltinTool.value && !builtinCardComponent.value) {
            event.preventDefault();
        }
    }
</script>

<style scoped>
    .tool-call-log-wrapper {
        width: 100%;
        margin: 0;
        cursor: default;
        user-select: none;
        -webkit-user-select: none;
        -moz-user-select: none;
        -ms-user-select: none;
    }

    .tool-call-terminal-args {
        max-height: 10rem;
        color: var(--color-code-foreground);
    }

    .tool-call-terminal-output {
        margin-top: 0.45rem;
        max-height: 16rem;
        color: var(--color-text-secondary);
    }

    /* A state, not a payload: keep it in the interface font, not the mono block. */
    .tool-call-terminal-status {
        margin: 0.45rem 0 0;
        color: var(--color-text-tertiary);
        font-size: 12px;
        line-height: 1.5;
    }

    @media (max-width: 640px) {
        .tool-call-toggle {
            align-items: flex-start;
        }
    }
</style>
