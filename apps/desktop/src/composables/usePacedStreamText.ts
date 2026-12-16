import { onScopeDispose, type Ref, ref, watch } from 'vue';

export const STREAMED_TEXT_SPEED_CHARS_PER_SECOND = 300;
export const STREAMED_TEXT_END_FLUSH_MS = 260;
export const STREAMED_TEXT_BLUR_DURATION_MS = 400;
export const STREAMED_TEXT_RENDER_INTERVAL_MS = 1000 / 30;

const graphemeSegmenter =
    typeof Intl.Segmenter === 'function'
        ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
        : undefined;

export interface PacedTextSnapshot {
    text: string;
    settled: boolean;
}

export function splitStreamCharacters(text: string): string[] {
    if (graphemeSegmenter) {
        return Array.from(graphemeSegmenter.segment(text), (entry) => entry.segment);
    }

    return Array.from(text);
}

export class PacedTextBuffer {
    private source = '';
    private characters: string[] = [];
    private visibleCharacters = 0;
    private visibleText = '';
    private fractionalCharacters = 0;
    private rate = 0;
    private streaming: boolean;
    private settled: boolean;
    private previousFrame: number | null = null;
    private finishDeadline: number | null = null;

    constructor(source: string, streaming: boolean, showExistingText = false) {
        this.streaming = streaming;
        this.source = source;
        this.characters = splitStreamCharacters(source);
        this.visibleCharacters = streaming && !showExistingText ? 0 : this.characters.length;
        this.visibleText = streaming && !showExistingText ? '' : source;
        this.settled = !streaming;
    }

    update(source: string, streaming: boolean, now: number): PacedTextSnapshot {
        const wasStreaming = this.streaming;

        if (source !== this.source) {
            const wasCaughtUp = this.visibleCharacters >= this.characters.length;
            if (!source.startsWith(this.source)) {
                this.characters = splitStreamCharacters(source);
                this.visibleCharacters = streaming ? 0 : this.characters.length;
                this.visibleText = streaming ? '' : source;
                this.fractionalCharacters = 0;
                this.rate = 0;
                this.previousFrame = null;
                this.finishDeadline = null;
                this.settled = !streaming;
            } else {
                this.characters = splitStreamCharacters(source);
                this.visibleText = this.characters.slice(0, this.visibleCharacters).join('');
                if (wasCaughtUp) this.previousFrame = now;
                if (!streaming && !wasStreaming && this.settled) {
                    this.visibleCharacters = this.characters.length;
                }
                if (this.visibleCharacters > this.characters.length) {
                    this.visibleCharacters = this.characters.length;
                }
                this.visibleText = this.characters.slice(0, this.visibleCharacters).join('');
            }

            this.source = source;
        }

        if (streaming !== wasStreaming) {
            this.streaming = streaming;
            if (streaming) {
                this.finishDeadline = null;
                this.settled = false;
            } else if (this.visibleCharacters >= this.characters.length) {
                this.settled = true;
            } else {
                this.finishDeadline = now + STREAMED_TEXT_END_FLUSH_MS;
            }
        }

        return this.snapshot();
    }

    advance(now: number): PacedTextSnapshot {
        if (this.settled) return this.snapshot();

        if (this.previousFrame === null) {
            this.previousFrame = now;
            return this.snapshot();
        }

        const deltaSeconds = Math.max(0, (now - this.previousFrame) / 1000);
        this.previousFrame = now;

        const backlog = this.characters.length - this.visibleCharacters;
        const previousVisibleCharacters = this.visibleCharacters;
        if (backlog > 0 && deltaSeconds > 0) {
            const targetRate = Math.max(STREAMED_TEXT_SPEED_CHARS_PER_SECOND * 0.4, backlog / 0.4);
            this.rate += (targetRate - this.rate) * Math.min(1, deltaSeconds * 5);
            this.fractionalCharacters += this.rate * deltaSeconds;
            const wholeCharacters = Math.floor(this.fractionalCharacters);
            this.fractionalCharacters -= wholeCharacters;
            this.visibleCharacters = Math.min(
                this.characters.length,
                this.visibleCharacters + wholeCharacters
            );
            if (this.visibleCharacters > previousVisibleCharacters) {
                this.visibleText += this.characters
                    .slice(previousVisibleCharacters, this.visibleCharacters)
                    .join('');
            }
        }

        if (!this.streaming && this.finishDeadline !== null && now >= this.finishDeadline) {
            this.visibleCharacters = this.characters.length;
            this.visibleText = this.source;
            this.fractionalCharacters = 0;
        }

        if (!this.streaming && this.visibleCharacters >= this.characters.length) {
            this.settled = true;
            this.finishDeadline = null;
        }

        return this.snapshot();
    }

    snapshot(): PacedTextSnapshot {
        return {
            text: this.visibleText,
            settled: this.settled,
        };
    }

    finishImmediately(): PacedTextSnapshot {
        this.streaming = false;
        this.visibleCharacters = this.characters.length;
        this.visibleText = this.source;
        this.fractionalCharacters = 0;
        this.finishDeadline = null;
        this.settled = true;
        return this.snapshot();
    }

    needsFrames(): boolean {
        return (
            !this.settled && (this.visibleCharacters < this.characters.length || !this.streaming)
        );
    }
}

interface PacedTextClient {
    buffer: PacedTextBuffer;
    onChange: (snapshot: PacedTextSnapshot) => void;
    snapshot: PacedTextSnapshot;
    lastPublishedAt: number;
}

class PagePacedTextScheduler {
    private readonly active = new Set<PacedTextClient>();
    private frame: number | null = null;

    subscribe(
        source: string,
        streaming: boolean,
        onChange: (snapshot: PacedTextSnapshot) => void,
        showExistingText: boolean
    ) {
        const buffer = new PacedTextBuffer(source, streaming, showExistingText);
        const client: PacedTextClient = {
            buffer,
            onChange,
            snapshot: buffer.snapshot(),
            lastPublishedAt: this.now(),
        };

        if (buffer.needsFrames()) this.active.add(client);
        this.requestFrame();

        return {
            update: (nextSource: string, nextStreaming: boolean) => {
                const snapshot = buffer.update(nextSource, nextStreaming, this.now());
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
                this.publish(client, client.buffer.finishImmediately());
            }
            this.active.clear();
            return;
        }

        this.frame = window.requestAnimationFrame((timestamp) => {
            this.frame = null;
            for (const client of this.active) {
                const snapshot = client.buffer.advance(timestamp);
                const needsFrames = client.buffer.needsFrames();
                if (
                    !needsFrames ||
                    snapshot.settled ||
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
        client: PacedTextClient,
        next: PacedTextSnapshot,
        timestamp = this.now()
    ): void {
        if (client.snapshot.text === next.text && client.snapshot.settled === next.settled) return;
        client.snapshot = next;
        client.lastPublishedAt = timestamp;
        client.onChange(next);
    }
}

const pageScheduler = new PagePacedTextScheduler();

export function usePacedStreamText(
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
