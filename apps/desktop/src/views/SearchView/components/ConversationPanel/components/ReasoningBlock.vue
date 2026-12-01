<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import MarkdownContent from '@components/MarkdownContent.vue';
    import { MARKDOWN_SCROLL_ROOT_KEY } from '@components/markdownScrollRoot';
    import { useMotion } from '@composables/useMotion';
    import {
        computed,
        onMounted,
        onUnmounted,
        provide,
        ref,
        useId,
        useTemplateRef,
        watch,
    } from 'vue';

    import { t } from '@/i18n';

    import { useLiveOutputDisclosure } from '../outputDisclosure';
    import { buildReasoningPreview } from './reasoningPreview';

    const props = defineProps<{
        content: string;
        isStreaming: boolean;
        startedAt?: number;
        endedAt?: number;
    }>();

    const contentId = useId();
    const { windowVisible } = useMotion();
    const preview = computed(() => buildReasoningPreview(props.content));
    const viewport = useTemplateRef<HTMLElement>('viewport');
    const rendered = useTemplateRef<HTMLElement>('rendered');
    provide(MARKDOWN_SCROLL_ROOT_KEY, () => viewport.value);
    const trace = useTemplateRef<HTMLElement>('trace');
    const { isExpanded, toggleExpanded } = useLiveOutputDisclosure(
        () => props.isStreaming,
        () => trace.value
    );
    const now = ref(Date.now());
    const fallbackStartedAt = ref(props.startedAt ?? now.value);
    let following = props.isStreaming;
    let readingTop: number | null = null;
    let placedTop = 0;
    let elapsedTimer: ReturnType<typeof setInterval> | null = null;

    const hasWallClockDuration = computed(
        () => props.startedAt !== undefined && props.endedAt !== undefined
    );
    const hasDuration = computed(() => hasWallClockDuration.value);
    const elapsedMs = computed(() => {
        if (props.isStreaming) {
            return Math.max(0, now.value - (props.startedAt ?? fallbackStartedAt.value));
        }
        if (hasWallClockDuration.value) {
            return Math.max(0, props.endedAt! - props.startedAt!);
        }
        return 0;
    });
    const elapsedSeconds = computed(() => Math.max(1, Math.floor(elapsedMs.value / 1000)));
    const label = computed(() =>
        t(props.isStreaming ? 'assistant.reasoning.thinking' : 'assistant.reasoning.completed')
    );

    function stopElapsedTimer() {
        if (elapsedTimer !== null) {
            clearInterval(elapsedTimer);
            elapsedTimer = null;
        }
    }

    /** 窗口隐藏时不需要逐秒刷新展示文本；恢复可见时按时间戳重算即可。 */
    function isDocumentHidden(): boolean {
        return !windowVisible.value || document.visibilityState === 'hidden';
    }

    function updateElapsed() {
        now.value = Date.now();
    }

    function startElapsedTimer() {
        stopElapsedTimer();
        updateElapsed();
        if (props.isStreaming && !isDocumentHidden()) {
            elapsedTimer = setInterval(updateElapsed, 1000);
        }
    }

    function handleVisibilityChange() {
        if (!props.isStreaming) {
            return;
        }

        if (isDocumentHidden()) {
            stopElapsedTimer();
            return;
        }

        startElapsedTimer();
    }

    watch(windowVisible, handleVisibilityChange);

    function handleContentScroll() {
        const el = viewport.value;
        if (!el || !isExpanded.value) return;
        const end = Math.max(0, el.scrollHeight - el.clientHeight);
        const top = el.scrollTop;
        // A delayed scroll from our own placement, or a clamp after a resize, is not a bookmark.
        if (Math.abs(top - Math.min(placedTop, end)) < 1) return;
        following = props.isStreaming && top > placedTop && end - top <= 1;
        readingTop = placedTop = top;
    }

    function toggleReading() {
        if (isExpanded.value) handleContentScroll();
        else {
            readingTop ??= 0;
            following = false;
        }
        toggleExpanded();
    }

    watch(
        () => props.isStreaming,
        (live) => {
            following = live && readingTop === null;
        },
        { flush: 'sync' }
    );

    watch(
        [isExpanded, () => props.isStreaming, viewport, rendered],
        ([open, , el, body], _, onCleanup) => {
            if (!open || !el || !body) return;
            const place = () => {
                const end = Math.max(0, el.scrollHeight - el.clientHeight);
                const target = following ? end : Math.min(readingTop ?? 0, end);
                if (Math.abs(el.scrollTop - target) >= 1) el.scrollTop = target;
                placedTop = el.scrollTop;
            };
            place();
            // Markdown batches its DOM updates after the text prop arrives. Follow the rendered size.
            if (typeof ResizeObserver === 'undefined') return;
            const observer = new ResizeObserver(() => {
                handleContentScroll();
                place();
            });
            observer.observe(body);
            observer.observe(el);
            onCleanup(() => observer.disconnect());
        },
        { flush: 'post' }
    );

    watch(
        () => [props.isStreaming, props.startedAt, props.endedAt] as const,
        ([, startedAt]) => {
            if (startedAt !== undefined) {
                fallbackStartedAt.value = startedAt;
            }
            startElapsedTimer();
        },
        { immediate: true }
    );

    onMounted(() => {
        document.addEventListener('visibilitychange', handleVisibilityChange);
    });

    onUnmounted(() => {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
        stopElapsedTimer();
    });
</script>

<template>
    <div class="reasoning-section w-full">
        <button
            type="button"
            class="reasoning-trigger cursor-pointer"
            :class="{ 'reasoning-trigger-preview': !isExpanded && preview }"
            :aria-expanded="isExpanded"
            :aria-controls="contentId"
            @click="toggleReading"
        >
            <span class="reasoning-heading">
                <span class="reasoning-label">
                    <span
                        class="reasoning-label-content"
                        :class="{ 'reasoning-shimmer t-text-shimmer': isStreaming }"
                    >
                        {{ label }}
                    </span>
                </span>
            </span>
            <template v-if="!isExpanded && preview">
                <span class="reasoning-preview" data-no-i18n="true" translate="no">
                    {{ preview }}
                </span>
            </template>
            <span
                v-if="isStreaming || hasDuration"
                class="reasoning-duration"
                data-no-i18n="true"
                translate="no"
            >
                {{ `(${elapsedSeconds}s)` }}
            </span>
        </button>

        <div
            :id="contentId"
            ref="trace"
            class="reasoning-trace"
            :class="{ 'reasoning-trace-expanded': isExpanded }"
            :aria-hidden="!isExpanded"
        >
            <div class="reasoning-trace-clip">
                <div class="reasoning-trace-inner">
                    <div
                        ref="viewport"
                        class="reasoning-content custom-scrollbar-thin"
                        @scroll="handleContentScroll"
                    >
                        <div v-if="isExpanded" ref="rendered" class="flow-root">
                            <MarkdownContent
                                :content="content"
                                :final="!isStreaming"
                                variant="reasoning"
                            />
                        </div>
                    </div>
                </div>
            </div>
        </div>
    </div>
</template>

<style scoped>
    .reasoning-section {
        font-family: var(--font-serif), serif;
    }

    .reasoning-trigger {
        display: inline-flex;
        width: fit-content;
        max-width: 100%;
        align-items: center;
        margin-inline: -0.375rem;
        border-radius: var(--radius-xs);
        padding: 0.25rem 0.375rem;
        color: var(--color-text-secondary);
        font-family: var(--font-serif), serif;
        /* Match the 0.9em tool-call log verb in the surrounding 15px message. */
        font-size: 0.9em;
        font-weight: 400;
        line-height: 1.5;
        text-align: left;
        transition: color var(--duration-quick) var(--ease-smooth-out);
    }

    .reasoning-trigger-preview {
        width: 100%;
    }

    .reasoning-trigger:hover {
        color: var(--color-text-primary);
    }

    .reasoning-trigger:focus-visible {
        background-color: var(--color-focus-surface);
        color: var(--color-text-primary);
    }

    .reasoning-heading {
        display: inline-flex;
        flex: 0 0 auto;
        min-width: 0;
        align-items: center;
        gap: 0.25rem;
    }

    .reasoning-label {
        min-width: 0;
        white-space: nowrap;
    }

    .reasoning-label-content {
        display: inline-block;
        white-space: nowrap;
    }

    .reasoning-shimmer {
        --text-shimmer-base: var(--color-text-secondary);
        --text-shimmer-highlight: var(--color-text-primary);
        color: var(--text-shimmer-base);
    }

    .reasoning-preview {
        min-width: 0;
        margin-left: 0.375rem;
        overflow: hidden;
        color: var(--color-text-tertiary);
        text-overflow: ellipsis;
        white-space: nowrap;
        transition: color var(--duration-quick) var(--ease-smooth-out);
    }

    .reasoning-trigger:hover .reasoning-preview {
        color: var(--color-text-secondary);
    }

    .reasoning-duration {
        flex: 0 0 auto;
        margin-left: 0.375rem;
        color: var(--color-text-tertiary);
        white-space: nowrap;
    }

    .reasoning-trace {
        display: grid;
        grid-template-rows: 0fr;
        opacity: 0;
        transition:
            grid-template-rows 400ms cubic-bezier(0.23, 1, 0.32, 1),
            opacity 250ms ease;
    }

    .reasoning-trace-expanded {
        grid-template-rows: 1fr;
        opacity: 1;
    }

    .reasoning-trace-clip {
        min-height: 0;
        overflow: hidden;
    }

    .reasoning-trace-inner {
        margin-top: 0.68rem;
        margin-left: 0;
    }

    .reasoning-content {
        max-height: 15rem;
        overflow-y: auto;
        overflow-anchor: none;
        scrollbar-gutter: stable;
        border-left: 0.5px solid var(--color-border-subtle);
        padding: 0.25rem 0.5rem 0.5rem 1rem;
        font-family: var(--font-serif), serif;
        font-size: 14px;
        line-height: 1.8;
        color: var(--color-text-secondary);
    }

    .reasoning-content :deep(p) {
        margin-bottom: 0.75em;
        color: var(--color-text-secondary);
    }

    .reasoning-content :deep(ul),
    .reasoning-content :deep(ol) {
        margin-bottom: 0.75em;
        padding-left: 1.25em;
    }

    .reasoning-content :deep(li) {
        margin-bottom: 0.5em;
        color: var(--color-text-secondary);
    }

    .reasoning-content :deep(strong) {
        color: var(--color-text-secondary);
        font-weight: 600;
    }

    .reasoning-content :deep(code) {
        border-radius: var(--radius-xs);
        background-color: var(--color-card-sunken);
        padding: 0.15em 0.35em;
        color: var(--color-text-secondary);
        font-family: var(--font-mono);
        font-size: 0.9em;
    }

    .reasoning-content :deep(h1),
    .reasoning-content :deep(h2),
    .reasoning-content :deep(h3),
    .reasoning-content :deep(h4),
    .reasoning-content :deep(h5),
    .reasoning-content :deep(h6) {
        color: var(--color-text-secondary);
        font-weight: 600;
    }

    @media (prefers-reduced-motion: reduce) {
        .reasoning-trace {
            transition: none;
        }
    }
</style>
