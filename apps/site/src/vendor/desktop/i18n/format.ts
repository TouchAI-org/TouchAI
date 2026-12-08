// Vendored verbatim from TouchAI pr-920 (e62eb2b9): apps/desktop/src/i18n/format.ts
import type { AppLocale } from '../config/locales';
import { getLocale } from '.';

type DateInput = Date | string | number | null | undefined;

function toDate(value: DateInput): Date | null {
    if (value === null || value === undefined || value === '') {
        return null;
    }

    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

function localeForFormatting(locale: AppLocale = getLocale()): string {
    return locale;
}

export function formatShortDate(value: DateInput, locale?: AppLocale): string {
    const date = toDate(value);
    if (!date) {
        return '';
    }

    return new Intl.DateTimeFormat(localeForFormatting(locale), {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
    }).format(date);
}

export function formatDateTime(value: DateInput, locale?: AppLocale): string {
    const date = toDate(value);
    if (!date) {
        return '';
    }

    return new Intl.DateTimeFormat(localeForFormatting(locale), {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    }).format(date);
}

export function formatMonthDay(value: DateInput, locale?: AppLocale): string {
    const date = toDate(value);
    if (!date) {
        return '';
    }

    return new Intl.DateTimeFormat(localeForFormatting(locale), {
        month: 'short',
        day: 'numeric',
    }).format(date);
}

export function formatTime(value: DateInput, locale?: AppLocale): string {
    const date = toDate(value);
    if (!date) {
        return '';
    }

    return new Intl.DateTimeFormat(localeForFormatting(locale), {
        hour: '2-digit',
        minute: '2-digit',
    }).format(date);
}

export function formatMessageTime(
    value: DateInput,
    now = new Date(),
    locale: AppLocale = getLocale()
): string {
    const date = toDate(value);
    if (!date) return '';

    const time = new Intl.DateTimeFormat(locale, {
        hour: 'numeric',
        minute: '2-digit',
        hourCycle: 'h23',
    }).format(date);
    const sameDay = (other: Date) =>
        date.getFullYear() === other.getFullYear() &&
        date.getMonth() === other.getMonth() &&
        date.getDate() === other.getDate();
    if (sameDay(now)) return time;

    // Calendar subtraction also handles local DST and year boundaries.
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    if (sameDay(yesterday)) {
        const day = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-1, 'day');
        return `${day} ${time}`;
    }

    const day =
        date.getFullYear() === now.getFullYear()
            ? formatMonthDay(date, locale)
            : formatShortDate(date, locale);
    return `${day} ${time}`;
}
