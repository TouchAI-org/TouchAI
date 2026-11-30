<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<template>
    <div :class="ROOT_CLASS">
        <button
            type="button"
            class="tool-call-log-button cursor-pointer"
            :aria-expanded="isExpanded"
            @click="handleSummaryClick"
        >
            <span class="tool-call-log-line">
                <span class="tool-call-log-verb">{{ verbText }}</span>
                <span
                    v-if="summaryText"
                    class="tool-call-log-content cursor-pointer"
                    data-no-i18n="true"
                    translate="no"
                >
                    {{ summaryText }}
                </span>
                <span v-if="displayDurationText" class="tool-call-log-tail">
                    <span class="tool-call-log-duration" data-no-i18n="true" translate="no">
                        {{ `(${displayDurationText})` }}
                    </span>
                </span>
            </span>
        </button>

        <MotionCollapse ref="detail" :open="isExpanded" lazy>
            <div class="mt-3">
                <Card padding="none" class="tool-call-bash-panel">
                    <div class="flex flex-wrap items-center justify-between gap-2 px-3 pt-3">
                        <span class="inline-flex min-w-0 items-center gap-2">
                            <span
                                class="tool-call-bash-shell-text truncate font-serif text-caption leading-tight text-text-secondary lowercase"
                                :data-no-i18n="isBashShellPayload ? 'true' : undefined"
                                :translate="isBashShellPayload ? 'no' : undefined"
                            >
                                {{ bashShellText }}
                            </span>
                            <Tooltip
                                v-if="bashCompressed"
                                as-child
                                :text="t('conversation.toolCall.compressedOutputEnabled')"
                            >
                                <span class="tool-call-compressed-icon">
                                    <AppIcon name="leaf" class="tool-call-compressed-icon-svg" />
                                </span>
                            </Tooltip>
                        </span>
                        <div class="ml-auto inline-flex shrink-0 items-center gap-2">
                            <StatusPill
                                appearance="text"
                                :tone="bashTone"
                                :class="['tool-call-bash-status-text', bashStatusClass]"
                            >
                                {{ bashStatusText }}
                            </StatusPill>
                            <span
                                v-if="displayDurationText"
                                class="tool-call-bash-panel-header-duration font-serif text-caption leading-tight text-text-tertiary tabular-nums"
                                data-no-i18n="true"
                                translate="no"
                            >
                                {{ displayDurationText }}
                            </span>
                        </div>
                    </div>

                    <CodeBlock variant="flush">
                        <button
                            type="button"
                            :aria-expanded="isCommandExpanded"
                            class="tool-call-bash-command-toggle"
                            @click.stop="handleCommandClick"
                        >
                            <code
                                :class="
                                    isCommandExpanded
                                        ? 'tool-call-bash-command tool-call-bash-command--expanded'
                                        : 'tool-call-bash-command tool-call-bash-command--collapsed'
                                "
                            >
                                <span class="tool-call-bash-prompt">$</span>
                                <template v-for="token in bashCommandTokens" :key="token.key">
                                    <span
                                        :class="[
                                            'tool-call-bash-token',
                                            `tool-call-bash-token--${token.kind}`,
                                        ]"
                                        :data-no-i18n="isBashCommandPayload ? 'true' : undefined"
                                        :translate="isBashCommandPayload ? 'no' : undefined"
                                    >
                                        {{ token.text }}
                                    </span>
                                </template>
                            </code>
                        </button>

                        <div class="tool-call-bash-output-block">
                            <CodeSurface
                                ref="codeSurfaceRef"
                                variant="plain"
                                scrollable
                                :class="
                                    hasBashOutput
                                        ? 'tool-call-bash-output'
                                        : 'tool-call-bash-output tool-call-bash-output--empty'
                                "
                                :data-no-i18n="hasBashOutput ? 'true' : undefined"
                                :translate="hasBashOutput ? 'no' : undefined"
                                :text="bashOutputText"
                                @scroll="handleOutputScroll"
                            />
                        </div>
                    </CodeBlock>
                </Card>
            </div>
        </MotionCollapse>
    </div>
</template>

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import MotionCollapse from '@components/MotionCollapse.vue';
    import { Card } from '@components/ui/card';
    import { CodeBlock } from '@components/ui/code-block';
    import { CodeSurface } from '@components/ui/code-surface';
    import { StatusPill } from '@components/ui/status-pill';
    import { Tooltip } from '@components/ui/tooltip';
    import { useMotion } from '@composables/useMotion';
    import {
        computed,
        nextTick,
        onBeforeUnmount,
        onMounted,
        ref,
        useTemplateRef,
        watch,
    } from 'vue';

    import type { ToolCallInfo } from '@/app/api/agent/history';
    import { isEmptyBashOutputText, parseBashToolResult } from '@/app/api/tools/results';
    import { t } from '@/i18n';
    import { formatCompactDuration, parseMillisecondDurationLabel } from '@/utils/duration';

    import { useLiveOutputDisclosure } from '../outputDisclosure';

    const ROOT_CLASS =
        'tool-call-bash-wrapper tool-call-log-wrapper paragraph-node touchai-markdown touchai-markdown--default';

    type BashCommandTokenKind =
        | 'space'
        | 'command'
        | 'flag'
        | 'string'
        | 'variable'
        | 'operator'
        | 'path'
        | 'plain';

    interface BashCommandToken {
        key: string;
        text: string;
        kind: BashCommandTokenKind;
    }

    interface Props {
        toolCall: ToolCallInfo;
        verbText: string;
        summaryText: string;
        durationText?: string | null;
    }

    const props = defineProps<Props>();
    const { windowVisible } = useMotion();

    const isCommandExpanded = ref(false);
    const durationNow = ref(Date.now());
    const codeSurfaceRef = ref<{ element: HTMLPreElement | null } | null>(null);
    /** The scroll owner lives inside ui/CodeSurface, so read its exposed element. */
    const bashOutputRef = computed<HTMLElement | null>(() => codeSurfaceRef.value?.element ?? null);
    const shouldFollowOutput = ref(true);
    let durationTimer: ReturnType<typeof setInterval> | null = null;
    let isSyncingOutputScroll = false;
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
    const bashResultMeta = computed(() => parseBashToolResult(props.toolCall.result));
    const bashCompressed = computed(() => bashResultMeta.value.compressed);
    const bashShellText = computed(() => bashResultMeta.value.shell || 'PowerShell');
    const isBashShellPayload = computed(() => Boolean(bashResultMeta.value.shell));
    const bashCommandText = computed(() => {
        return (
            normalizeInlineText(props.toolCall.arguments?.command) ||
            props.summaryText ||
            t('conversation.toolCall.commandFallback')
        );
    });
    const isBashCommandPayload = computed(() => {
        return Boolean(normalizeInlineText(props.toolCall.arguments?.command) || props.summaryText);
    });
    const liveDurationMs = computed(() => {
        if (
            !isAutoExpandedStatus.value ||
            typeof props.toolCall.startedAt !== 'number' ||
            !Number.isFinite(props.toolCall.startedAt)
        ) {
            return null;
        }

        return Math.max(0, durationNow.value - props.toolCall.startedAt);
    });
    const displayDurationText = computed(
        () =>
            formatCompactDuration(liveDurationMs.value, {
                minimumUnit: 'second',
                rounding: 'floor',
            }) ||
            formatCompactDuration(props.toolCall.durationMs, {
                minimumUnit: 'second',
                clampToOneSecond: true,
            }) ||
            formatCompactDuration(parseMillisecondDurationLabel(props.durationText), {
                minimumUnit: 'second',
                clampToOneSecond: true,
            }) ||
            formatCompactDuration(parseMillisecondDurationLabel(bashResultMeta.value.duration), {
                minimumUnit: 'second',
                clampToOneSecond: true,
            }) ||
            props.durationText ||
            bashResultMeta.value.duration ||
            null
    );
    const bashOutputValue = computed(() => {
        const output = bashResultMeta.value.output?.trim();
        return isEmptyBashOutputText(output) ? null : output;
    });
    const bashOutputText = computed(() => {
        if (props.toolCall.status === 'awaiting_approval') {
            return t('conversation.toolCall.waitingUserApproval');
        }

        if (props.toolCall.status === 'executing') {
            return bashOutputValue.value || t('conversation.toolCall.commandRunning');
        }

        if (props.toolCall.status === 'rejected') {
            return t('conversation.toolCall.userRejected');
        }

        if (props.toolCall.status === 'cancelled') {
            return bashOutputValue.value || t('conversation.toolCall.commandCancelled');
        }

        if (bashOutputValue.value) {
            return bashOutputValue.value;
        }

        if (props.toolCall.status === 'error') {
            return t('conversation.toolCall.noErrorOutput');
        }

        return t('conversation.toolCall.noOutput');
    });
    const hasBashOutput = computed(() => Boolean(bashOutputValue.value));
    const bashCommandTokens = computed(() => tokenizeBashCommand(bashCommandText.value));
    const bashStatusClass = computed(() => {
        return getStatusClassName('tool-call-bash-status--', statusType.value);
    });
    const bashStatusText = computed(() => {
        return getToolStatusText(props.toolCall.status, statusType.value);
    });
    const bashTone = computed<'running' | 'success' | 'warning' | 'danger' | 'neutral'>(() => {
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
    const isAutoExpandedStatus = computed(
        () => props.toolCall.status === 'executing' || props.toolCall.status === 'awaiting_approval'
    );

    const detail = useTemplateRef<InstanceType<typeof MotionCollapse>>('detail');
    const { isExpanded, toggleExpanded } = useLiveOutputDisclosure(
        () => isAutoExpandedStatus.value,
        () => detail.value?.$el
    );

    function isDocumentHidden(): boolean {
        return !windowVisible.value || document.visibilityState === 'hidden';
    }

    function startDurationTimer() {
        if (durationTimer !== null) {
            return;
        }
        durationTimer = setInterval(() => {
            durationNow.value = Date.now();
        }, 1000);
    }

    watch(
        [isAutoExpandedStatus, () => props.toolCall.startedAt],
        ([isLive]) => {
            stopDurationTimer();
            durationNow.value = Date.now();

            if (!isLive || typeof props.toolCall.startedAt !== 'number' || isDocumentHidden()) {
                return;
            }

            startDurationTimer();
        },
        { immediate: true }
    );

    function handleVisibilityChange() {
        if (!isAutoExpandedStatus.value || typeof props.toolCall.startedAt !== 'number') {
            return;
        }

        if (isDocumentHidden()) {
            stopDurationTimer();
            return;
        }

        durationNow.value = Date.now();
        startDurationTimer();
    }

    watch(windowVisible, handleVisibilityChange);

    // 输出内容持续增长时，如果用户之前就在底部，则继续跟随最新内容；
    // 用户主动向上翻阅时保留阅读位置，直到再次滚到底部。
    watch(
        () => bashOutputText.value,
        () => {
            void syncExpandedOutput();
        }
    );

    watch(isExpanded, (expanded) => {
        if (expanded) {
            void syncExpandedOutput();
        } else {
            isCommandExpanded.value = false;
        }
    });

    onMounted(() => {
        document.addEventListener('visibilitychange', handleVisibilityChange);
        void syncExpandedOutput();
    });

    onBeforeUnmount(() => {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
        stopDurationTimer();
    });

    function normalizeInlineText(value: unknown): string | null {
        if (typeof value !== 'string') {
            return null;
        }

        const trimmed = value.trim();
        return trimmed || null;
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

        return t('common.success');
    }

    function getStatusClassName(
        prefix: string,
        statusTypeValue: 'running' | 'error' | 'completed' | 'rejected' | 'cancelled'
    ): string {
        if (statusTypeValue === 'running') {
            return `${prefix}running`;
        }

        if (statusTypeValue === 'error') {
            return `${prefix}error`;
        }

        if (statusTypeValue === 'rejected') {
            return `${prefix}rejected`;
        }

        if (statusTypeValue === 'cancelled') {
            return `${prefix}cancelled`;
        }

        return `${prefix}completed`;
    }

    function hasSelectionWithin(target: EventTarget | null): boolean {
        const selection = window.getSelection();
        return Boolean(
            selection &&
            !selection.isCollapsed &&
            target instanceof Node &&
            selection.containsNode(target, true)
        );
    }

    function handleSummaryClick(event: MouseEvent) {
        if (hasSelectionWithin(event.currentTarget)) return;
        toggleExpanded();
    }

    function toggleCommandExpanded() {
        isCommandExpanded.value = !isCommandExpanded.value;
    }

    function handleCommandClick(event: MouseEvent) {
        if (hasSelectionWithin(event.currentTarget)) return;
        toggleCommandExpanded();
    }

    function stopDurationTimer() {
        if (durationTimer !== null) {
            clearInterval(durationTimer);
            durationTimer = null;
        }
    }

    function isOutputScrolledToBottom(element: HTMLElement): boolean {
        return element.scrollHeight - element.scrollTop - element.clientHeight <= 8;
    }

    function syncOutputToBottom() {
        const element = bashOutputRef.value;
        if (!element || !shouldFollowOutput.value) {
            return;
        }

        const maxScrollTop = Math.max(0, element.scrollHeight - element.clientHeight);
        if (element.scrollTop === maxScrollTop) {
            return;
        }

        isSyncingOutputScroll = true;
        element.scrollTop = maxScrollTop;
        if (typeof window !== 'undefined' && 'requestAnimationFrame' in window) {
            window.requestAnimationFrame(() => {
                isSyncingOutputScroll = false;
            });
        } else {
            isSyncingOutputScroll = false;
        }
    }

    function handleOutputScroll() {
        const element = bashOutputRef.value;
        if (!element || !isExpanded.value) {
            return;
        }

        // Ignore the scroll event generated by our own jump to the bottom, but
        // still treat an upward user scroll in the same frame as manual input.
        if (isSyncingOutputScroll && isOutputScrolledToBottom(element)) {
            isSyncingOutputScroll = false;
            return;
        }

        isSyncingOutputScroll = false;
        shouldFollowOutput.value = isOutputScrolledToBottom(element);
    }

    async function syncExpandedOutput() {
        await nextTick();
        if (isExpanded.value) {
            syncOutputToBottom();
        }
    }

    function tokenizeBashCommand(command: string): BashCommandToken[] {
        const segments = command.match(
            /(\r?\n|\s+|&&|\|\||\|>|2>>|2>|1>>|1>|>>|[|;<>()[\]{}]|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\$\{[^}]+\}|\$[A-Za-z_][\w.:-]*|-[A-Za-z0-9][\w-]*|[^\s|;<>()[\]{}]+)/g
        ) ?? [command];
        const tokens: BashCommandToken[] = [];
        let didMarkCommand = false;

        for (const segment of segments) {
            if (/^\s+$/.test(segment)) {
                pushBashCommandToken(tokens, segment, 'space');
                continue;
            }

            if (/^(?:&&|\|\||\|>|2>>|2>|1>>|1>|>>|[|;<>()[\]{}])$/.test(segment)) {
                pushBashCommandToken(tokens, segment, 'operator');
                continue;
            }

            if (/^['"]/.test(segment) || /^@['"]/.test(segment)) {
                pushBashCommandToken(tokens, segment, 'string');
                continue;
            }

            if (/^\$\{[^}]+\}$/.test(segment) || /^\$[A-Za-z_][\w.:-]*$/.test(segment)) {
                pushBashCommandToken(tokens, segment, 'variable');
                continue;
            }

            if (/^-{1,2}[A-Za-z0-9][\w-]*$/.test(segment)) {
                pushBashCommandToken(tokens, segment, 'flag');
                continue;
            }

            if (!didMarkCommand) {
                pushBashCommandToken(tokens, segment, 'command');
                didMarkCommand = true;
                continue;
            }

            if (looksLikePath(segment)) {
                pushBashCommandToken(tokens, segment, 'path');
                continue;
            }

            pushBashCommandToken(tokens, segment, 'plain');
        }

        return tokens;
    }

    function pushBashCommandToken(
        tokens: BashCommandToken[],
        text: string,
        kind: BashCommandTokenKind
    ) {
        tokens.push({
            key: `${tokens.length}-${kind}-${text}`,
            text,
            kind,
        });
    }

    function looksLikePath(token: string): boolean {
        return (
            /^[A-Za-z]:[\\/]/.test(token) ||
            /^[.~]{1,2}[\\/]/.test(token) ||
            token.includes('\\') ||
            token.includes('/')
        );
    }
</script>

<style scoped>
    .tool-call-bash-wrapper {
        width: 100%;
        margin: 0;
        cursor: default;
        user-select: none;
        -webkit-user-select: none;
        -moz-user-select: none;
        -ms-user-select: none;
    }

    .tool-call-log-button {
        display: block;
        width: 100%;
        padding: 0;
        border: 0;
        background: transparent;
        text-align: left;
        cursor: pointer;
        font: inherit;
        color: inherit;
    }

    .tool-call-log-button:focus-visible {
        outline: none;
    }

    .tool-call-log-button:focus-visible .tool-call-log-line {
        background-color: var(--color-focus-surface);
        border-radius: var(--radius-xs);
    }

    .tool-call-log-line {
        display: flex;
        min-width: 0;
        align-items: baseline;
        overflow: hidden;
        color: var(--color-text-secondary);
        white-space: nowrap;
        transition: color var(--duration-quick) var(--ease-smooth-out);
    }

    .tool-call-bash-wrapper:hover .tool-call-log-line {
        color: var(--color-text-primary);
    }

    .tool-call-log-verb,
    .tool-call-log-content,
    .tool-call-log-duration {
        font-size: 0.9em;
    }

    .tool-call-log-content,
    .tool-call-log-duration {
        color: var(--color-text-tertiary);
        transition: color var(--duration-quick) var(--ease-smooth-out);
    }

    .tool-call-log-content {
        cursor: pointer;
        user-select: text;
        -webkit-user-select: text;
    }

    .tool-call-bash-wrapper:hover .tool-call-log-content,
    .tool-call-bash-wrapper:hover .tool-call-log-duration {
        color: var(--color-text-secondary);
    }

    .tool-call-compressed-icon {
        display: inline-flex;
        align-items: center;
        color: var(--color-text-tertiary);
    }

    .tool-call-compressed-icon-svg {
        width: calc(var(--spacing) * 3.5);
        height: calc(var(--spacing) * 3.5);
    }

    .tool-call-bash-command-toggle {
        display: block;
        width: 100%;
        padding: 0;
        border: 0;
        background: transparent;
        text-align: left;
        cursor: pointer;
    }

    .tool-call-bash-command-toggle:focus-visible {
        outline: none;
    }

    .tool-call-bash-command-toggle:focus-visible .tool-call-bash-command {
        background-color: var(--color-focus-surface);
        border-radius: var(--radius-xs);
    }

    .tool-call-bash-command {
        display: block;
        margin: 0;
        padding: 0;
        overflow-x: auto;
        font-family: var(--font-mono);
        font-size: 12px;
        line-height: 1.65;
        white-space: pre-wrap;
        word-break: break-word;
        color: var(--color-code-foreground);
        cursor: text;
        user-select: text;
        -webkit-user-select: text;
    }

    .tool-call-bash-command--collapsed {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .tool-call-bash-command--expanded {
        white-space: pre-wrap;
    }

    .tool-call-bash-prompt {
        margin-right: 0.35ch;
        color: var(--color-text-tertiary);
    }

    .tool-call-bash-token--command {
        color: var(--color-code-foreground);
        font-weight: 700;
    }

    .tool-call-bash-token--flag {
        color: var(--color-text-primary);
    }

    .tool-call-bash-token--string {
        color: var(--color-status-success);
    }

    .tool-call-bash-token--variable {
        color: var(--color-status-running);
    }

    .tool-call-bash-token--operator {
        color: var(--color-text-tertiary);
    }

    .tool-call-bash-token--path {
        color: var(--color-text-secondary);
    }

    .tool-call-bash-token--plain {
        color: var(--color-text-secondary);
    }

    .tool-call-bash-output-block {
        margin-top: 0.45rem;
    }

    /* Layout only: ui/CodeSurface owns the mono treatment and scroll skin. */
    .tool-call-bash-output {
        max-height: 14rem;
        color: var(--color-text-secondary);
        cursor: text;
        user-select: text;
        -webkit-user-select: text;
    }

    .tool-call-bash-output--empty {
        color: var(--color-text-tertiary);
    }
</style>
