import { describe, expect, it } from 'vitest';

import { formatMessageTime } from '@/i18n/format';

describe('given a message timestamp in the local calendar', () => {
    const now = new Date(2026, 10, 28, 15, 0);

    it('user sees only the clock time when reading a message from today', () => {
        expect(formatMessageTime(new Date(2026, 10, 28, 8, 2), now, 'zh-CN')).toBe('8:02');
    });

    it('user sees yesterday and its clock time when reading a message from the previous day', () => {
        expect(formatMessageTime(new Date(2026, 10, 27, 13, 2), now, 'zh-CN')).toBe('昨天 13:02');
    });

    it('user sees yesterday across a year boundary when reading a recent message', () => {
        expect(
            formatMessageTime(new Date(2025, 11, 31, 23, 58), new Date(2026, 0, 1, 0, 2), 'zh-CN')
        ).toBe('昨天 23:58');
    });

    it('user sees the date for older messages and the year for a previous year', () => {
        expect(formatMessageTime(new Date(2026, 10, 25, 13, 2), now, 'zh-CN')).toBe(
            '11月25日 13:02'
        );
        expect(formatMessageTime(new Date(2025, 10, 25, 13, 2), now, 'zh-CN')).toBe(
            '2025年11月25日 13:02'
        );
    });

    it('user sees the relative date in the selected app language', () => {
        expect(formatMessageTime(new Date(2026, 10, 27, 13, 2), now, 'en-US')).toBe(
            'yesterday 13:02'
        );
    });

    it('user sees no invalid date when message metadata is unavailable', () => {
        for (const timestamp of [null, undefined, NaN, 'invalid', '']) {
            expect(formatMessageTime(timestamp, now, 'zh-CN')).toBe('');
        }
    });
});
