// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { CaptureError, MAX_BODY_CHARS } from './protocol.js';

/** What one injected read may copy; the pages cap their own copy to this same bound. */
export const MAX_SELECTION_CHARS = 20_000;

/** Normalize visible text once; callers decide whether the result may become a body. */
export function clean(value, limit = MAX_BODY_CHARS) {
    return String(value ?? '')
        .replace(/\r\n?/gu, '\n')
        .trim()
        .slice(0, limit);
}

/** A page selection from an earlier read is never a body; only this entry's own text is. */
export function resolveSelection(explicitSelection, snapshot, intent = null) {
    // The toolbar, a moment note and a right-clicked reply address an object, not a range.
    if (intent === 'parent' || intent === 'time' || intent === 'reply') return '';
    if (snapshot?.selectionInvalid) throw new CaptureError('unsupported-selection');
    const menu = measured(explicitSelection);
    const live = measured(snapshot?.selectionText);
    const real = Number(snapshot?.selectionChars ?? live.chars);
    // No menu copy or no live range means nothing was selected, which is not a parent save.
    if (!menu.chars || !live.chars) throw new CaptureError('unsupported-selection');
    // Whatever side is over the bound can only be a cut copy, so it is never a full quote.
    if (
        menu.chars > MAX_SELECTION_CHARS ||
        live.chars > MAX_SELECTION_CHARS ||
        real > MAX_SELECTION_CHARS ||
        menu.text !== live.text ||
        menu.chars !== real
    ) {
        throw new CaptureError('unsupported-selection');
    }
    return live.text;
}

/** Normalizes a passage once and reports its real length, since a cut copy proves nothing. */
function measured(value) {
    const text = clean(value, Number.MAX_SAFE_INTEGER);
    return { text, chars: text.length };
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

/** A whole reply is never cut to fit, since a saved half is not the reply the user pointed at. */
export function requireFullBody(value) {
    const body = clean(value, Number.MAX_SAFE_INTEGER);
    if (!body) throw new CaptureError('missing-body');
    if (body.length > MAX_BODY_CHARS) throw new CaptureError('body-too-large');
    return body;
}

/**
 * A reply save exists only when the isolated world handed out its target and the page still
 * reports the same server id, so neither an intent string nor an address hash can stand in.
 */
export function requireReply(snapshot, options) {
    const reply = snapshot?.reply;
    const expected = String(options?.reply?.id ?? '');
    if (!reply || typeof reply !== 'object' || !expected || String(reply.id ?? '') !== expected) {
        const reason = String(snapshot?.replyReason ?? '');
        throw new CaptureError(
            ['navigated', 'detached', 'moved', 'identity-changed'].includes(reason)
                ? 'target-stale'
                : 'no-reply-target'
        );
    }
    return reply;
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

export function formatTime(totalSeconds) {
    const seconds = Math.max(0, Math.trunc(totalSeconds));
    const hours = Math.floor(seconds / 3_600);
    const minutes = Math.floor((seconds % 3_600) / 60);
    const rest = seconds % 60;
    const pad = (value) => String(value).padStart(2, '0');
    return hours > 0 ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${minutes}:${pad(rest)}`;
}
