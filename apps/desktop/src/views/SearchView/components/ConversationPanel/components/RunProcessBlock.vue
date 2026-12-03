<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<template>
    <div
        class="pb-1"
        data-run-process
        :class="{ 'border-b border-border-subtle/50': state === 'finished' && !isExpanded }"
    >
        <button
            v-if="state !== 'continued'"
            type="button"
            class="group/run flex w-full min-w-0 items-center gap-1 pt-2 pb-1 text-left font-serif text-reading leading-relaxed text-message-muted transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-strong aria-disabled:cursor-default"
            :aria-expanded="isExpanded"
            :aria-controls="contentId"
            :aria-disabled="isWorking || undefined"
            data-run-trigger
            @click="toggleExpanded"
        >
            <span class="min-w-0 truncate" data-run-label data-no-i18n="true" translate="no">
                {{ label }}
            </span>
            <AppIcon
                v-if="!isWorking"
                name="chevron-right"
                aria-hidden="true"
                class="size-3.5 shrink-0 translate-y-px text-message-action transition-transform"
                :class="{ 'rotate-90': isExpanded }"
            />
            <span
                class="ml-auto shrink-0 pl-3 text-caption text-message-muted opacity-0 transition-opacity group-hover/run:opacity-100 group-focus-visible/run:opacity-100"
                data-run-time
                data-no-i18n="true"
                translate="no"
            >
                {{ timeText }}
            </span>
        </button>

        <MotionCollapse :open="isExpanded" lazy>
            <div
                :id="contentId"
                class="grid gap-3"
                :class="{ 'mt-2': state !== 'continued' }"
                data-run-body
            >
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
        /** A continued item stays readable while the next item owns the clock. */
        state: 'working' | 'continued' | 'finished';
        startedAt?: number;
        endedAt?: number;
        /** Whole-turn duration recorded when the turn settled. */
        durationMs?: number;
        /** Wall-clock start of this reply, shown on the right only while hovered. */
        timestamp: number;
    }>();

    const { windowVisible } = useMotion();
    const contentId = useId();
    const isWorking = computed(() => props.state === 'working');
    const isExpanded = ref(props.state !== 'finished');
    const now = ref(Date.now());
    const finishedAt = ref<number | undefined>(props.endedAt);
    let elapsedTimer: ReturnType<typeof setInterval> | null = null;

    const timeText = computed(() => formatTime(props.timestamp));
    const durationMs = computed(() => {
        const recordedDuration = props.durationMs;
        if (
            !isWorking.value &&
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
        const endedAt = isWorking.value ? now.value : (finishedAt.value ?? props.endedAt);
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
        return t(isWorking.value ? 'assistant.run.working' : 'assistant.run.worked', {
            duration: formatDuration(duration),
        });
    });

    function formatDuration(duration: number): string {
        const totalSeconds = Math.max(1, Math.round(duration / 1000));
        const hours = Math.floor(totalSeconds / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const seconds = totalSeconds % 60;

        if (hours > 0) {
            return t('assistant.run.hoursMinutes', { hours, minutes });
        }
        if (minutes > 0) {
            return t('assistant.run.minutesSeconds', { minutes, seconds });
        }
        return t('assistant.run.seconds', { seconds: totalSeconds });
    }

    function toggleExpanded() {
        if (props.state !== 'finished') {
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
        if (isWorking.value && !isDocumentHidden()) {
            elapsedTimer = setInterval(updateElapsed, 250);
        }
    }

    function handleVisibilityChange() {
        if (!isWorking.value) {
            return;
        }

        if (isDocumentHidden()) {
            stopElapsedTimer();
            return;
        }

        startElapsedTimer();
    }

    watch(windowVisible, handleVisibilityChange);

    // Collapse when the run settles; manual toggles win afterwards.
    watch(
        () => props.state,
        (state, previous) => {
            isExpanded.value = state !== 'finished';
            if (state === 'working') finishedAt.value = undefined;
            else if (previous === 'working') finishedAt.value = Date.now();
            startElapsedTimer();
        },
        { immediate: true }
    );

    watch(
        () => props.endedAt,
        (endedAt) => {
            if (isWorking.value || endedAt === undefined) {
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
    [data-run-process] :deep(.tool-call-log-line) {
        color: var(--color-message-muted);
        font-size: 1em;
    }

    [data-run-process] :deep(.tool-call-log-verb),
    [data-run-process] :deep(.tool-call-log-content),
    [data-run-process] :deep(.tool-call-log-duration) {
        color: inherit;
        font-size: 1em;
    }
</style>
