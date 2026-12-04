<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<template>
    <div data-run-process :aria-busy="isStreaming">
        <div
            class="group/run flex w-full min-w-0 cursor-pointer items-center gap-1 border-b border-border-subtle/50 font-serif text-message-meta leading-relaxed text-message-muted"
            data-run-row
        >
            <button
                type="button"
                class="flex min-w-0 flex-1 cursor-pointer items-center gap-1 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-strong"
                :aria-expanded="isExpanded"
                :aria-controls="contentId"
                :aria-disabled="!canCollapse || undefined"
                data-run-trigger
                @click="toggleExpanded"
            >
                <span class="min-w-0 truncate" data-run-label data-no-i18n="true" translate="no">
                    {{ statusText || label }}
                </span>
                <AppIcon
                    v-if="canCollapse"
                    name="chevron-right"
                    aria-hidden="true"
                    class="size-3.5 shrink-0 translate-y-px text-message-action transition-transform"
                    :class="{ 'rotate-90': isExpanded }"
                />
            </button>
            <span
                class="ml-auto shrink-0 cursor-text pl-3 text-caption text-message-muted opacity-0 transition-opacity select-text group-hover/run:opacity-100 group-has-focus-visible/run:opacity-100"
                data-run-time
                data-no-i18n="true"
                translate="no"
            >
                {{ timeText }}
            </span>
        </div>

        <MotionCollapse
            :open="isExpanded"
            :data-run-answer-streaming="isAnswerStreaming || undefined"
            lazy
        >
            <div :id="contentId" class="mt-2 grid gap-3 empty:mt-0" data-run-body>
                <slot />
            </div>
        </MotionCollapse>
    </div>
</template>

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import MotionCollapse from '@components/MotionCollapse.vue';
    import { useMotion } from '@composables/useMotion';
    import { computed, onMounted, onUnmounted, ref, useId, watch } from 'vue';

    import { t } from '@/i18n';
    import { formatTime } from '@/i18n/format';

    const props = defineProps<{
        isStreaming: boolean;
        isCompleted: boolean;
        isAnswerStreaming?: boolean;
        statusText?: string;
        startedAt?: number;
        endedAt?: number;
        /** Whole-turn duration recorded when the turn settled. */
        durationMs?: number;
        /** Wall-clock start of this reply, shown on the right only while hovered. */
        timestamp: number;
    }>();

    const { windowVisible } = useMotion();
    const contentId = useId();
    const canCollapse = computed(() =>
        props.isStreaming ? props.isAnswerStreaming === true : props.isCompleted
    );
    const isExpanded = ref(!canCollapse.value);
    const now = ref(Date.now());
    const finishedAt = ref<number | undefined>(props.endedAt);
    let elapsedTimer: ReturnType<typeof setInterval> | null = null;

    const timeText = computed(() => formatTime(props.timestamp));
    const durationMs = computed(() => {
        const recordedDuration = props.durationMs;
        if (
            !props.isStreaming &&
            typeof recordedDuration === 'number' &&
            Number.isFinite(recordedDuration) &&
            recordedDuration >= 0
        ) {
            return recordedDuration;
        }
        const startedAt = props.startedAt;
        if (startedAt === undefined) {
            return undefined;
        }
        const endedAt = props.isStreaming ? now.value : (finishedAt.value ?? props.endedAt);
        if (endedAt === undefined) {
            return undefined;
        }
        return Math.max(0, endedAt - startedAt);
    });
    const label = computed(() => {
        const duration = durationMs.value;
        if (duration === undefined) {
            return t('assistant.run.title');
        }
        return t(props.isStreaming ? 'assistant.run.working' : 'assistant.run.worked', {
            duration: formatDuration(duration),
        });
    });

    function formatDuration(duration: number): string {
        const totalSeconds = Math.max(1, Math.round(duration / 1000));
        const days = Math.floor(totalSeconds / 86400);
        const hours = Math.floor((totalSeconds % 86400) / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const seconds = totalSeconds % 60;

        if (days > 0) {
            return t('assistant.run.daysHoursMinutesSeconds', {
                days,
                hours,
                minutes,
                seconds,
            });
        }
        if (hours > 0) {
            return t('assistant.run.hoursMinutesSeconds', { hours, minutes, seconds });
        }
        if (minutes > 0) {
            return t('assistant.run.minutesSeconds', { minutes, seconds });
        }
        return t('assistant.run.seconds', { seconds: totalSeconds });
    }

    function toggleExpanded() {
        if (!canCollapse.value) {
            return;
        }
        isExpanded.value = !isExpanded.value;
    }

    function stopElapsedTimer() {
        if (elapsedTimer !== null) {
            clearInterval(elapsedTimer);
            elapsedTimer = null;
        }
    }

    /** Stop refreshing while hidden; recompute from timestamps when visible again. */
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
            elapsedTimer = setInterval(updateElapsed, 250);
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

    watch(canCollapse, (collapsible) => {
        isExpanded.value = !collapsible;
    });

    watch(
        () => props.isStreaming,
        (streaming, wasStreaming) => {
            if (streaming) {
                finishedAt.value = undefined;
            } else {
                if (wasStreaming) {
                    finishedAt.value = Date.now();
                }
            }
            startElapsedTimer();
        },
        { immediate: true }
    );

    watch(
        () => props.endedAt,
        (endedAt) => {
            if (props.isStreaming || endedAt === undefined) {
                return;
            }
            finishedAt.value = Math.max(finishedAt.value ?? 0, endedAt);
        }
    );

    onMounted(() => {
        document.addEventListener('visibilitychange', handleVisibilityChange);
    });

    onUnmounted(() => {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
        stopElapsedTimer();
    });
</script>

<style scoped>
    .t-acc-panel[data-run-answer-streaming='true'][data-open='false'],
    .t-acc-panel[data-run-answer-streaming='true'][data-open='false'] :deep(.t-acc-panel-inner) {
        transition: none;
    }

    [data-run-process] :deep(.tool-call-log-line) {
        color: var(--color-message-muted);
        font-size: var(--text-message-meta);
    }

    [data-run-process] :deep(.tool-call-log-verb),
    [data-run-process] :deep(.tool-call-log-content),
    [data-run-process] :deep(.tool-call-log-duration) {
        color: inherit;
        font-size: 1em;
    }
</style>
