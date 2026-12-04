// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { CaptureError, MAX_BODY_CHARS } from './protocol.js';

/** Normalize visible text once; callers decide whether the result may become a body. */
export function clean(value, limit = MAX_BODY_CHARS) {
    return String(value ?? '')
        .replace(/\r\n?/gu, '\n')
        .trim()
        .slice(0, limit);
}

/** X posts have no title; the first saved sentence is the recognisable label. */
export function firstLine(value, limit = 500) {
    return clean(value, 4_000).split('\n')[0].trim().slice(0, limit);
}

export function requireTitle(...candidates) {
    for (const candidate of candidates) {
        const title = clean(candidate, 500);
        if (title) return title;
    }
    throw new CaptureError('missing-title');
}

export function requireBody(...candidates) {
    for (const candidate of candidates) {
        const body = clean(candidate);
        if (body) return body;
    }
    throw new CaptureError('missing-body');
}

/** Short stable key for an excerpt that has no site-provided anchor. */
export function stableKey(value) {
    let hash = 0x811c9dc5;
    for (const character of clean(value, 4_000)) {
        hash ^= character.codePointAt(0) ?? 0;
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
}

/** Only accept a link that stays on the same origin and topic path. */
export function sameTopicUrl(candidate, base, pattern) {
    try {
        const url = new URL(candidate, base);
        if (!pattern.test(url.href)) return null;
        return url.href;
    } catch {
        return null;
    }
}

export function parseSeconds(value) {
    if (value === null || value === undefined || value === '') return 0;
    const text = String(value).trim();
    if (/^\d+$/u.test(text)) return Number(text);
    const match = text.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/u);
    if (!match) return 0;
    const seconds =
        Number(match[1] ?? 0) * 3_600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0);
    return Number.isSafeInteger(seconds) ? seconds : 0;
}

export function formatTime(totalSeconds) {
    const seconds = Math.max(0, Math.trunc(totalSeconds));
    const hours = Math.floor(seconds / 3_600);
    const minutes = Math.floor((seconds % 3_600) / 60);
    const rest = seconds % 60;
    const pad = (value) => String(value).padStart(2, '0');
    return hours > 0 ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${minutes}:${pad(rest)}`;
}
