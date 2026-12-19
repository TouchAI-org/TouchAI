import { onScopeDispose, type Ref, ref, watch } from 'vue';

export const STREAMED_TEXT_BLUR_DURATION_MS = 150;
/** Coalesce incoming chunks to one UI snapshot per 50 ms, independent of text length. */
export const STREAMED_TEXT_RENDER_INTERVAL_MS = 50;

const graphemeSegmenter =
    typeof Intl.Segmenter === 'function'
        ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
        : undefined;

export function splitStreamCharacters(text: string): string[] {
    if (graphemeSegmenter) {
        return Array.from(graphemeSegmenter.segment(text), (entry) => entry.segment);
    }

    return Array.from(text);
}

export interface StreamedTextSnapshot {
    text: string;
    settled: boolean;
}

export class StreamedTextBuffer {
    private source: string;
    private visibleText: string;
    private streaming: boolean;
    private settled: boolean;

    constructor(source: string, streaming: boolean, showExistingText = false) {
        this.source = source;
        this.visibleText = streaming && !showExistingText ? '' : source;
        this.streaming = streaming;
        this.settled = !streaming;
    }

    update(source: string, streaming: boolean): StreamedTextSnapshot {
        this.source = source;
        this.streaming = streaming;
        this.settled = !streaming;

        if (!streaming) {
            this.visibleText = source;
        }

        return this.snapshot();
    }

    advance(now: number, lastPublishedAt: number): StreamedTextSnapshot {
        if (this.streaming && this.source !== this.visibleText) {
            if (now - lastPublishedAt >= STREAMED_TEXT_RENDER_INTERVAL_MS) {
                this.visibleText = this.source;
            }
        }

        return this.snapshot();
    }

    flush(): StreamedTextSnapshot {
        this.visibleText = this.source;
        return this.snapshot();
    }

    snapshot(): StreamedTextSnapshot {
        return { text: this.visibleText, settled: this.settled };
    }

    needsFrames(): boolean {
        return this.streaming && this.source !== this.visibleText;
    }
}

interface StreamedTextClient {
    buffer: StreamedTextBuffer;
    onChange: (snapshot: StreamedTextSnapshot) => void;
    snapshot: StreamedTextSnapshot;
    lastPublishedAt: number;
}

class PageStreamedTextScheduler {
    private readonly active = new Set<StreamedTextClient>();
    private frame: number | null = null;

    subscribe(
        source: string,
        streaming: boolean,
        onChange: (snapshot: StreamedTextSnapshot) => void,
        showExistingText: boolean
    ) {
        const buffer = new StreamedTextBuffer(source, streaming, showExistingText);
        const client: StreamedTextClient = {
            buffer,
            onChange,
            snapshot: buffer.snapshot(),
            lastPublishedAt: this.now(),
        };

        if (buffer.needsFrames()) this.active.add(client);
        this.requestFrame();

        return {
            update: (nextSource: string, nextStreaming: boolean) => {
                const snapshot = buffer.update(nextSource, nextStreaming);
                this.publish(client, snapshot);

                if (buffer.needsFrames()) this.active.add(client);
                else this.active.delete(client);
                this.requestFrame();
            },
            dispose: () => {
                this.active.delete(client);
                if (this.active.size === 0 && this.frame !== null) {
                    if (typeof window !== 'undefined') window.cancelAnimationFrame(this.frame);
                    this.frame = null;
                }
            },
        };
    }

    private now(): number {
        return typeof performance === 'undefined' ? Date.now() : performance.now();
    }

    private requestFrame(): void {
        if (this.active.size === 0 || this.frame !== null) return;
        if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
            for (const client of this.active) {
                this.publish(client, client.buffer.flush());
            }
            this.active.clear();
            return;
        }

        this.frame = window.requestAnimationFrame((timestamp) => {
            this.frame = null;
            for (const client of this.active) {
                const snapshot = client.buffer.advance(timestamp, client.lastPublishedAt);
                const needsFrames = client.buffer.needsFrames();
                if (
                    !needsFrames ||
                    timestamp - client.lastPublishedAt >= STREAMED_TEXT_RENDER_INTERVAL_MS
                ) {
                    this.publish(client, snapshot, timestamp);
                }
                if (needsFrames) this.active.add(client);
                else this.active.delete(client);
            }
            this.requestFrame();
        });
    }

    private publish(
        client: StreamedTextClient,
        next: StreamedTextSnapshot,
        timestamp = this.now()
    ): void {
        if (client.snapshot.text === next.text && client.snapshot.settled === next.settled) return;
        client.snapshot = next;
        client.lastPublishedAt = timestamp;
        client.onChange(next);
    }
}

const pageScheduler = new PageStreamedTextScheduler();

export function useStreamedText(
    source: () => string,
    streaming: () => boolean,
    options: { showExistingText?: boolean } = {}
): { text: Ref<string>; settled: Ref<boolean>; active: Ref<boolean> } {
    const initialStreaming = streaming();
    const initialSource = source();
    const showExistingText = options.showExistingText ?? false;
    const text = ref(initialStreaming && !showExistingText ? '' : initialSource);
    const settled = ref(!initialStreaming);
    const active = ref(initialStreaming);
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    const client = pageScheduler.subscribe(
        initialSource,
        initialStreaming,
        (snapshot) => {
            text.value = snapshot.text;
            settled.value = snapshot.settled;

            if (!snapshot.settled) {
                if (settleTimer !== null) {
                    clearTimeout(settleTimer);
                    settleTimer = null;
                }
                active.value = true;
            } else if (snapshot.text.length > 0 && active.value) {
                if (settleTimer !== null) clearTimeout(settleTimer);
                settleTimer = setTimeout(() => {
                    settleTimer = null;
                    active.value = false;
                }, STREAMED_TEXT_BLUR_DURATION_MS);
            } else {
                active.value = false;
            }
        },
        showExistingText
    );

    watch(
        [source, streaming],
        ([nextSource, nextStreaming]) => client.update(nextSource, nextStreaming),
        { flush: 'sync' }
    );
    onScopeDispose(() => {
        client.dispose();
        if (settleTimer !== null) clearTimeout(settleTimer);
    });

    return { text, settled, active };
}
