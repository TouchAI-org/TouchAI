import { afterEach, describe, expect, it, vi } from 'vitest';
import { effectScope, ref } from 'vue';

import { useStreamedText } from '@/composables/useStreamedText';

function createStream(initialText = '', initialStreaming = true, showExistingText = false) {
    let now = 0;
    let nextFrameId = 0;
    const frames = new Map<number, FrameRequestCallback>();
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
        const id = ++nextFrameId;
        frames.set(id, callback);
        return id;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
        frames.delete(id);
    });

    const scope = effectScope();
    const source = ref(initialText);
    const streaming = ref(initialStreaming);
    const display = scope.run(() =>
        useStreamedText(
            () => source.value,
            () => streaming.value,
            { showExistingText }
        )
    )!;

    return {
        source,
        streaming,
        display,
        dispose: () => scope.stop(),
        frame() {
            now += 1000 / 60;
            const callbacks = [...frames.values()];
            frames.clear();
            callbacks.forEach((callback) => callback(now));
        },
    };
}

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe('user reads output at the model delivery speed', () => {
    it('user given fast output, when updates arrive on adjacent frames, then sees the latest text on every frame without queued playback', () => {
        const stream = createStream();

        try {
            stream.source.value = 'First batch';
            stream.frame();
            expect(stream.display.text.value).toBe('First batch');

            stream.source.value = 'First batch, second';
            stream.frame();
            expect(stream.display.text.value).toBe('First batch, second');

            stream.source.value = 'First batch, latest';
            stream.frame();
            expect(stream.display.text.value).toBe('First batch, latest');
        } finally {
            stream.dispose();
        }
    });

    it('user given a large output burst, when the next display frame arrives, then sees all received text', () => {
        const stream = createStream();
        const text = '中文👩‍💻 streamed output\n'.repeat(500);
        try {
            stream.source.value = text;
            expect(stream.display.text.value).toBe('');

            for (let frame = 0; frame < 4; frame += 1) stream.frame();

            expect(stream.display.text.value).toBe(text);
            expect(stream.display.settled.value).toBe(false);
        } finally {
            stream.dispose();
        }
    });

    it('user given continuous fast output, when reading, then stays within one render window of the source', () => {
        const stream = createStream();
        const snapshots: string[] = [];
        try {
            for (let frame = 0; frame < 120; frame += 1) {
                for (let chunk = 0; chunk < 10; chunk += 1) stream.source.value += 'word ';
                snapshots.push(stream.source.value);
                stream.frame();
                const oldestAllowed = snapshots[Math.max(0, frame - 3)] ?? '';
                expect(stream.display.text.value.length).toBeGreaterThanOrEqual(
                    frame < 3 ? 0 : oldestAllowed.length
                );
                expect(stream.source.value.startsWith(stream.display.text.value)).toBe(true);
            }
            for (let frame = 0; frame < 4; frame += 1) stream.frame();
            expect(stream.display.text.value).toBe(stream.source.value);
        } finally {
            stream.dispose();
        }
    });

    it('user given pending text, when the model finishes, then sees the full answer immediately', () => {
        vi.useFakeTimers();
        const stream = createStream();
        try {
            stream.source.value = 'The full answer. '.repeat(1000);
            stream.streaming.value = false;

            expect(stream.display.text.value).toBe(stream.source.value);
            expect(stream.display.settled.value).toBe(true);
            expect(stream.display.active.value).toBe(true);
            vi.advanceTimersByTime(401);
            expect(stream.display.active.value).toBe(false);
            expect(stream.display.text.value).toBe(stream.source.value);
        } finally {
            stream.dispose();
        }
    });

    it('user given an open live panel, when it mounts, then sees output received before opening', () => {
        const stream = createStream('Already received', true, true);
        try {
            expect(stream.display.text.value).toBe('Already received');
            stream.source.value += ' and the latest output';
            for (let frame = 0; frame < 4; frame += 1) stream.frame();
            expect(stream.display.text.value).toBe(stream.source.value);
        } finally {
            stream.dispose();
        }
    });

    it('user given a paused stream, when a new burst arrives, then sees the latest text inside the render window', () => {
        const stream = createStream('First');
        try {
            for (let frame = 0; frame < 60; frame += 1) stream.frame();
            stream.source.value = 'First and the rest';
            for (let frame = 0; frame < 3; frame += 1) stream.frame();
            expect(stream.display.text.value).toBe(stream.source.value);
        } finally {
            stream.dispose();
        }
    });

    it('user given non-streaming text, when it changes, then sees the new text without a render delay', () => {
        const stream = createStream('Before', false);
        try {
            stream.source.value = 'After';
            expect(stream.display.text.value).toBe('After');
            expect(stream.display.active.value).toBe(false);
        } finally {
            stream.dispose();
        }
    });

    it('user given a replaced answer, when the next display frame arrives, then sees only the replacement', () => {
        const stream = createStream('Old answer');
        try {
            stream.source.value = 'Discarded pending text';
            stream.source.value = 'Replacement';
            for (let frame = 0; frame < 4; frame += 1) stream.frame();
            expect(stream.display.text.value).toBe('Replacement');
        } finally {
            stream.dispose();
        }
    });

    it('user given text, when the next display frame arrives, then sees it without waiting for another chunk', () => {
        const stream = createStream();
        try {
            stream.source.value = 'Latest';
            for (let frame = 0; frame < 3; frame += 1) stream.frame();
            expect(stream.display.text.value).toBe('Latest');
        } finally {
            stream.dispose();
        }
    });
});
