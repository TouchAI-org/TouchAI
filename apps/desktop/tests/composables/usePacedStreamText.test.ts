import { describe, expect, it } from 'vitest';

import { PacedTextBuffer } from '@/composables/usePacedStreamText';

describe('user reads a streamed answer', () => {
    it('user given text before streaming starts then sees that existing text', () => {
        const existingText = 'Already available';
        const buffer = new PacedTextBuffer('', false);

        buffer.update(existingText, false, 0);
        buffer.update(existingText, true, 1);

        expect(buffer.snapshot()).toEqual({ text: existingText, settled: false });
    });

    it('user opening live output sees text that arrived before the view mounted and paces later text', () => {
        const alreadyReceived = 'The command started';
        const completeText = `${alreadyReceived} and returned a result.`;
        const buffer = new PacedTextBuffer(alreadyReceived, true, true);

        expect(buffer.snapshot()).toEqual({ text: alreadyReceived, settled: false });

        buffer.update(completeText, true, 0);
        expect(buffer.snapshot().text).toBe(alreadyReceived);
        buffer.advance(0);

        let snapshot = buffer.snapshot();
        for (let time = 16; time <= 300; time += 16) snapshot = buffer.advance(time);

        expect(snapshot.text.startsWith(alreadyReceived)).toBe(true);
        expect(snapshot.text.length).toBeGreaterThan(alreadyReceived.length);
        expect(snapshot.text.length).toBeLessThan(completeText.length);
    });

    it('user sees uneven chunks paced over frames and the remainder flushes after the stream ends', () => {
        const firstBurst = 'The answer ';
        const completeText = `${firstBurst}arrives in another burst.`;
        const buffer = new PacedTextBuffer('', true);
        buffer.update(firstBurst, true, 0);
        buffer.advance(0);

        let snapshot = buffer.snapshot();
        for (let time = 16; time <= 160; time += 16) {
            snapshot = buffer.advance(time);
        }

        expect(snapshot.text.length).toBeGreaterThan(0);
        expect(snapshot.text.length).toBeLessThan(firstBurst.length);

        const visibleBeforeBurst = snapshot.text;
        buffer.update(completeText, true, 170);
        expect(buffer.snapshot().text).toBe(visibleBeforeBurst);

        for (let time = 176; time <= 350; time += 16) {
            snapshot = buffer.advance(time);
        }
        expect(snapshot.text.startsWith(visibleBeforeBurst)).toBe(true);
        expect(snapshot.text.length).toBeLessThan(completeText.length);

        buffer.update(completeText, false, 350);
        for (let time = 366; time <= 622; time += 16) {
            snapshot = buffer.advance(time);
        }

        expect(snapshot).toEqual({ text: completeText, settled: true });
    });

    it('user sees a new burst paced after a quiet gap instead of catching up instantly', () => {
        const buffer = new PacedTextBuffer('', true);
        buffer.update('a', true, 0);
        buffer.advance(0);

        for (let time = 16; time <= 200; time += 16) {
            buffer.advance(time);
        }
        expect(buffer.snapshot().text).toBe('a');

        buffer.update('abcd', true, 1200);
        const snapshot = buffer.advance(1216);

        expect(snapshot.text.startsWith('a')).toBe(true);
        expect(snapshot.text.length).toBeLessThan(4);
    });

    it('user sees CJK and joined emoji characters without partial graphemes', () => {
        const completeText = '中👩‍💻文';
        const validPrefixes = new Set(['', '中', '中👩‍💻', completeText]);
        const buffer = new PacedTextBuffer('', true);
        buffer.update(completeText, true, 0);
        buffer.advance(0);

        for (let time = 16; time <= 1_000; time += 16) {
            const snapshot = buffer.advance(time);
            expect(validPrefixes.has(snapshot.text)).toBe(true);
        }
    });
});
