<script setup lang="ts">
    import { computed, onUnmounted, shallowRef, watch } from 'vue';

    import {
        splitStreamCharacters,
        STREAMED_TEXT_BLUR_DURATION_MS,
        STREAMED_TEXT_FRAME_INTERVAL_MS,
    } from '@/composables/useStreamedText';

    const props = withDefaults(
        defineProps<{ text: string; animate: boolean; keepWordsTogether?: boolean }>(),
        { keepWordsTogether: true }
    );

    interface RevealBatch {
        id: number;
        start: number;
        end: number;
        bornAt: number;
        delay: string;
    }

    interface Segment {
        key: string;
        text: string;
        delay?: string;
    }

    interface DisplayGroup {
        key: string;
        nowrap: boolean;
        segments: Segment[];
    }

    const batches = shallowRef<RevealBatch[]>([]);
    let previousText = '';
    let lastGraphemeStart = 0;
    let previousUpdateTime: number | null = null;
    let nextBatchId = 0;
    let cleanupTimer: ReturnType<typeof setTimeout> | null = null;
    const wordPattern =
        /[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]+/gu;

    function segmentsBetween(start: number, end: number): Segment[] {
        const segments: Segment[] = [];
        let cursor = start;
        for (const batch of batches.value) {
            if (batch.end <= cursor) continue;
            if (batch.start >= end) break;
            if (batch.start > cursor) {
                segments.push({
                    key: `text-${cursor}`,
                    text: props.text.slice(cursor, batch.start),
                });
                cursor = batch.start;
            }
            const batchEnd = Math.min(batch.end, end);
            segments.push({
                key: `batch-${batch.id}`,
                text: props.text.slice(cursor, batchEnd),
                delay: batch.delay,
            });
            cursor = batchEnd;
        }
        if (cursor < end) {
            segments.push({ key: `text-${cursor}`, text: props.text.slice(cursor, end) });
        }
        return segments;
    }

    const groups = computed<DisplayGroup[]>(() => {
        const result: DisplayGroup[] = [];
        const append = (start: number, end: number, nowrap = false) => {
            if (start >= end) return;
            for (const segment of segmentsBetween(start, end)) {
                const previous = result[result.length - 1];
                if (nowrap && previous?.nowrap && previous.key === `word-${start}`) {
                    previous.segments.push(segment);
                } else {
                    result.push({
                        key: nowrap ? `word-${start}` : segment.key,
                        nowrap,
                        segments: [segment],
                    });
                }
            }
        };

        if (!props.keepWordsTogether) {
            append(0, props.text.length);
            return result;
        }

        let cursor = 0;
        for (const word of props.text.matchAll(wordPattern)) {
            const start = word.index;
            const end = start + word[0].length;
            append(cursor, start);
            append(start, end, true);
            cursor = end;
        }
        append(cursor, props.text.length);
        return result;
    });

    const now = () => (typeof performance === 'undefined' ? Date.now() : performance.now());

    function scheduleCleanup(): void {
        if (cleanupTimer !== null) clearTimeout(cleanupTimer);
        cleanupTimer = null;
        const oldest = batches.value[0];
        if (!oldest) return;
        cleanupTimer = setTimeout(
            () => {
                cleanupTimer = null;
                const threshold = now() - STREAMED_TEXT_BLUR_DURATION_MS;
                batches.value = batches.value.filter((batch) => batch.bornAt > threshold);
                scheduleCleanup();
            },
            Math.max(0, oldest.bornAt + STREAMED_TEXT_BLUR_DURATION_MS - now())
        );
    }

    watch(
        () => [props.text, props.animate] as const,
        ([text, animate]) => {
            const updatedAt = now();
            const appending = text.startsWith(previousText);
            let start = appending ? previousText.length : 0;
            if (text !== previousText) {
                const suffix = splitStreamCharacters(text.slice(appending ? lastGraphemeStart : 0));
                if (appending && suffix[0] !== previousText.slice(lastGraphemeStart)) {
                    start = lastGraphemeStart;
                }
                lastGraphemeStart = text.length - (suffix[suffix.length - 1]?.length ?? 0);
            }

            const retained = appending
                ? batches.value
                      .filter((batch) => batch.start < start)
                      .map((batch) => ({ ...batch, end: Math.min(batch.end, start) }))
                      .filter((batch) => batch.start < batch.end)
                : [];
            if (animate && start < text.length) {
                const elapsed = Math.min(
                    previousUpdateTime === null
                        ? STREAMED_TEXT_FRAME_INTERVAL_MS
                        : updatedAt - previousUpdateTime,
                    STREAMED_TEXT_FRAME_INTERVAL_MS
                );
                retained.push({
                    id: nextBatchId++,
                    start,
                    end: text.length,
                    bornAt: updatedAt - elapsed,
                    delay: `${-elapsed}ms`,
                });
            }

            batches.value = retained;
            previousText = text;
            previousUpdateTime = updatedAt;
            scheduleCleanup();
        },
        { immediate: true }
    );

    onUnmounted(() => {
        if (cleanupTimer !== null) clearTimeout(cleanupTimer);
    });
</script>

<template>
    <span class="touchai-streamed-text">
        <template v-for="group in groups" :key="group.key">
            <span v-if="group.nowrap" class="touchai-stream-word">
                <template v-for="segment in group.segments" :key="segment.key">
                    <span
                        v-if="segment.delay !== undefined"
                        class="touchai-stream-blur-unit"
                        :style="{ '--stream-unit-delay': segment.delay }"
                    >
                        {{ segment.text }}
                    </span>
                    <template v-else>{{ segment.text }}</template>
                </template>
            </span>
            <template v-for="segment in group.segments" v-else :key="segment.key">
                <span
                    v-if="segment.delay !== undefined"
                    class="touchai-stream-blur-unit"
                    :style="{ '--stream-unit-delay': segment.delay }"
                >
                    {{ segment.text }}
                </span>
                <template v-else>{{ segment.text }}</template>
            </template>
        </template>
    </span>
</template>
