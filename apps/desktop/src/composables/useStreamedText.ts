import { computed, onScopeDispose, type Ref, ref, watch } from 'vue';

export const STREAMED_TEXT_BLUR_DURATION_MS = 150;
/** Fallback time span used to align a new reveal with its first rendered frame. */
export const STREAMED_TEXT_FRAME_INTERVAL_MS = 1000 / 60;

const graphemeSegmenter =
    typeof Intl.Segmenter === 'function'
        ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
        : undefined;

export function splitStreamCharacters(text: string): string[] {
    return graphemeSegmenter
        ? Array.from(graphemeSegmenter.segment(text), (entry) => entry.segment)
        : Array.from(text);
}

// Coalesce all live surfaces onto one browser frame; there is no playback queue.
const pendingUpdates = new Set<() => void>();
let frame: number | null = null;

function publishPendingUpdates(): void {
    frame = null;
    const updates = [...pendingUpdates];
    pendingUpdates.clear();
    updates.forEach((publish) => publish());
}

function scheduleUpdate(publish: () => void): void {
    pendingUpdates.add(publish);
    if (frame !== null) return;
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
        publishPendingUpdates();
    } else {
        frame = window.requestAnimationFrame(publishPendingUpdates);
    }
}

function cancelUpdate(publish: () => void): void {
    pendingUpdates.delete(publish);
    if (pendingUpdates.size === 0 && frame !== null) {
        window.cancelAnimationFrame(frame);
        frame = null;
    }
}

export function useStreamedText(
    source: () => string,
    streaming: () => boolean,
    options: { showExistingText?: boolean } = {}
): { text: Ref<string>; settled: Ref<boolean>; active: Ref<boolean> } {
    const text = ref(streaming() && !options.showExistingText ? '' : source());
    const settled = computed(() => !streaming());
    const active = ref(streaming());
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    const publish = () => {
        text.value = source();
    };

    watch(
        [source, streaming],
        ([nextSource, isStreaming]) => {
            if (settleTimer !== null) {
                clearTimeout(settleTimer);
                settleTimer = null;
            }
            if (isStreaming) {
                active.value = true;
                scheduleUpdate(publish);
                return;
            }

            cancelUpdate(publish);
            text.value = nextSource;
            if (active.value && nextSource.length > 0) {
                settleTimer = setTimeout(() => {
                    settleTimer = null;
                    active.value = false;
                }, STREAMED_TEXT_BLUR_DURATION_MS);
            } else {
                active.value = false;
            }
        },
        { immediate: true, flush: 'sync' }
    );
    onScopeDispose(() => {
        cancelUpdate(publish);
        if (settleTimer !== null) clearTimeout(settleTimer);
    });

    return { text, settled, active };
}
