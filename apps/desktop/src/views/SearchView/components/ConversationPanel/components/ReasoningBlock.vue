<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import MarkdownContent from '@components/MarkdownContent.vue';
    import { MARKDOWN_SCROLL_ROOT_KEY } from '@components/markdownScrollRoot';
    import ActivityLabel from '@components/ui/activity-label/ActivityLabel.vue';
    import { DisclosureRow } from '@components/ui/disclosure-row';
    import { setScrollTopWithoutReveal } from '@components/ui/scroll-area/activity';
    import { useVisibleClock } from '@composables/useVisibleClock';
    import { computed, provide, ref, useId, useTemplateRef, watch } from 'vue';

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
    const preview = computed(() => buildReasoningPreview(props.content));
    const viewport = useTemplateRef<HTMLElement>('viewport');
    const rendered = useTemplateRef<HTMLElement>('rendered');
    provide(MARKDOWN_SCROLL_ROOT_KEY, () => viewport.value);
    const trace = useTemplateRef<HTMLElement>('trace');
    const { isExpanded, toggleExpanded } = useLiveOutputDisclosure(
        () => props.isStreaming,
        () => trace.value
    );
    const now = useVisibleClock(() => props.isStreaming, 1000);
    const fallbackStartedAt = ref(props.startedAt ?? now.value);
    let following = props.isStreaming;
    let readingTop: number | null = null;
    let placedTop = 0;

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
                if (Math.abs(el.scrollTop - target) >= 1) setScrollTopWithoutReveal(el, target);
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
        },
        { immediate: true }
    );
</script>

<template>
    <div class="reasoning-section w-full">
        <DisclosureRow
            class="reasoning-trigger cursor-pointer"
            :class="{ 'reasoning-trigger-preview': !isExpanded && preview }"
            :expanded="isExpanded"
            :controls="contentId"
            @click="toggleReading"
        >
            <span class="reasoning-heading">
                <span class="reasoning-label">
                    <ActivityLabel class="reasoning-label-content" :active="isStreaming">
                        {{ label }}
                    </ActivityLabel>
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
        </DisclosureRow>

        <div
            :id="contentId"
            ref="trace"
            class="reasoning-trace"
            :class="{ 'reasoning-trace-expanded': isExpanded }"
            :aria-hidden="!isExpanded"
        >
            <div class="reasoning-trace-clip">
                <div class="reasoning-trace-inner">
                    <div ref="viewport" class="reasoning-content" @scroll="handleContentScroll">
                        <div
                            v-if="isExpanded || isStreaming"
                            v-show="isExpanded"
                            ref="rendered"
                            class="flow-root"
                        >
                            <MarkdownContent
                                :content="content"
                                :final="!isStreaming"
                                :streaming="isStreaming"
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
        margin-inline: calc(var(--spacing) * -1.5);
        border-radius: var(--radius-xs);
        padding: var(--spacing) calc(var(--spacing) * 1.5);
        color: var(--color-text-secondary);
        font-family: var(--font-serif), serif;
        font-size: var(--text-message-meta);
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
        gap: var(--spacing);
    }

    .reasoning-label {
        min-width: 0;
        white-space: nowrap;
    }

    .reasoning-label-content {
        display: inline-block;
        white-space: nowrap;
    }

    .reasoning-preview {
        min-width: 0;
        margin-left: calc(var(--spacing) * 1.5);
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
        margin-left: calc(var(--spacing) * 1.5);
        color: var(--color-text-tertiary);
        white-space: nowrap;
    }

    .reasoning-trace {
        display: grid;
        grid-template-rows: 0fr;
        opacity: 0;
        transition:
            grid-template-rows var(--duration-slow) var(--ease-smooth-out),
            opacity var(--duration-fast) var(--ease-smooth-out);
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
        margin-top: calc(var(--spacing) * 2.72);
        margin-left: 0;
    }

    .reasoning-content {
        max-height: calc(var(--spacing) * 60);
        overflow-y: auto;
        overflow-anchor: none;
        scrollbar-gutter: stable;
        border-left: var(--stroke-hairline) solid var(--color-border-subtle);
        padding: var(--spacing) calc(var(--spacing) * 2) calc(var(--spacing) * 2)
            calc(var(--spacing) * 4);
        font-family: var(--font-serif), serif;
        font-size: var(--text-body);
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
