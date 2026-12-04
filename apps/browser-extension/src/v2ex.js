// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { clean, firstLine, requireBody, requireTitle, stableKey } from './capture.js';
import { CaptureError } from './protocol.js';

const V2EX_TOPIC = /^https:\/\/(?:www\.)?v2ex\.com\/t\/(\d+)(?:[/?#].*)?$/u;

/** The topic id is the parent identity; a reply id is the child anchor. */
export function locateV2ex(url) {
    const match = String(url ?? '').match(V2EX_TOPIC);
    if (!match) return null;
    return { topicId: match[1] };
}

function topicUrl(topicId) {
    return `https://www.v2ex.com/t/${topicId}`;
}

function replyUrl(topicId, replyId) {
    return `${topicUrl(topicId)}#r_${replyId}`;
}

/**
 * Save the topic, one reply, or the selected part of a reply. The displayed floor number
 * is never used; only the server reply id becomes the anchor.
 */
export function captureV2ex(snapshot, selectionText = '') {
    const location = locateV2ex(snapshot?.url);
    if (!location) throw new CaptureError('unsupported-page');

    const selection = clean(selectionText || snapshot?.selectionText);
    const replyId = /^\d+$/u.test(String(snapshot?.replyId ?? ''))
        ? String(snapshot.replyId)
        : null;
    const title = requireTitle(
        snapshot?.title,
        firstLine(selection),
        firstLine(snapshot?.body),
        firstLine(snapshot?.replyBody)
    );
    const author = clean(snapshot?.replyAuthor, 200) || clean(snapshot?.author, 200) || null;

    if (replyId) {
        const body = requireBody(selection, snapshot?.replyBody);
        return {
            site_instance: 'v2ex.com',
            object_key: `topic:${location.topicId}`,
            target_key: `reply:${replyId}/whole`,
            title,
            author,
            body,
            body_origin: '作者原文',
            content_hash: null,
            note: null,
            coverage: selection ? 'excerpt' : 'full',
            open_url: replyUrl(location.topicId, replyId),
            open_precision: 'exact',
            selector_kind: selection ? 'quote' : 'reply',
            selector_value: selection || replyId,
        };
    }

    if (selection) {
        return {
            site_instance: 'v2ex.com',
            object_key: `topic:${location.topicId}`,
            target_key: `excerpt:${stableKey(selection)}/whole`,
            title,
            author,
            body: selection,
            body_origin: '作者原文',
            content_hash: null,
            note: null,
            coverage: 'excerpt',
            open_url: topicUrl(location.topicId),
            open_precision: 'parent',
            selector_kind: 'quote',
            selector_value: selection,
        };
    }

    return {
        site_instance: 'v2ex.com',
        object_key: `topic:${location.topicId}`,
        target_key: 'topic/whole',
        title,
        author,
        body: requireBody(snapshot?.body),
        body_origin: '作者原文',
        content_hash: null,
        note: null,
        coverage: 'full',
        open_url: topicUrl(location.topicId),
        open_precision: 'exact',
        selector_kind: 'topic',
        selector_value: null,
    };
}

/**
 * Injected into the page by chrome.scripting.executeScript. It must stay self-contained:
 * no imports, no closures, no Chrome APIs. It reads only what the user can already see.
 */
export function readV2exPage() {
    const match = location.pathname.match(/^\/t\/(\d+)/u);
    const selection = window.getSelection();
    const selectionText =
        selection && !selection.isCollapsed ? selection.toString().trim().slice(0, 20_000) : '';
    const anchor =
        selection?.anchorNode instanceof Element
            ? selection.anchorNode
            : selection?.anchorNode?.parentElement;
    const replyElement = anchor?.closest('[data-reply-id], .cell[id^="r_"]') ?? null;
    const replyId =
        replyElement?.getAttribute('data-reply-id') ??
        replyElement?.id?.replace(/^r_/u, '') ??
        null;
    const replyBody = replyElement?.querySelector('.reply_content')?.innerText ?? '';
    const replyAuthor =
        replyElement?.querySelector('a[href^="/member/"]')?.textContent?.trim() ?? null;
    const title =
        document.querySelector('h1')?.textContent?.trim() ??
        document.title.replace(/\s*-\s*V2EX\s*$/u, '').trim();
    const body = document.querySelector('.topic_content')?.innerText ?? '';
    return {
        url: location.href,
        title,
        body: body.trim(),
        author: null,
        selectionText,
        replyId,
        replyBody: replyBody.trim(),
        replyAuthor,
        topicId: match?.[1] ?? null,
    };
}
