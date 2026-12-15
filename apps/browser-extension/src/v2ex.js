// Copyright (c) 2026. 千诚. Licensed under GPL v3

import {
    clean,
    firstLine,
    requireBody,
    requireFullBody,
    requireReply,
    requireTitle,
    resolveSelection,
    stableKey,
} from './capture.js';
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
export function captureV2ex(snapshot, selectionText = '', options = {}) {
    const location = locateV2ex(snapshot?.url);
    if (!location) throw new CaptureError('unsupported-page');

    if (options.intent === 'reply') {
        const reply = requireReply(snapshot, options);
        const replyNumber = /^\d+$/u.test(String(reply.id ?? '')) ? String(reply.id) : null;
        if (!replyNumber) throw new CaptureError('no-reply-target');
        const body = requireFullBody(reply.body);
        return {
            site_instance: 'v2ex.com',
            object_key: `topic:${location.topicId}`,
            target_key: `reply:${replyNumber}/whole`,
            title: requireTitle(snapshot?.title, firstLine(body)),
            // The reply's own byline signs it, and the topic author never stands in.
            author: clean(reply.author, 200) || null,
            body,
            body_origin: '作者原文',
            content_hash: null,
            note: null,
            coverage: 'full',
            open_url: replyUrl(location.topicId, replyNumber),
            open_precision: 'exact',
            selector_kind: 'reply',
            selector_value: replyNumber,
        };
    }

    const selection = resolveSelection(selectionText, snapshot, options.intent ?? null);
    // Only the reply holding the marked range is addressed; an address hash never names an entry.
    const replyId =
        options.intent === 'parent' || !selection
            ? null
            : /^\d+$/u.test(String(snapshot?.replyId ?? ''))
              ? String(snapshot.replyId)
              : null;
    const author =
        options.intent === 'parent'
            ? clean(snapshot?.author, 200) || null
            : clean(snapshot?.replyAuthor, 200) || clean(snapshot?.author, 200) || null;
    const title = requireTitle(
        snapshot?.title,
        firstLine(selection),
        firstLine(snapshot?.body),
        firstLine(snapshot?.replyBody)
    );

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
        // A passage no reply holds must sit inside the topic body, not just somewhere on the page.
        const topicText = clean(snapshot?.topicText, Number.MAX_SAFE_INTEGER);
        if (!topicText.includes(selection)) throw new CaptureError('unsupported-selection');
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
 * The save entry decides whether a page selection may be read at all.
 */
export function readV2exPage(intent, token) {
    const match = location.pathname.match(/^\/t\/(\d+)/u);
    const fields = 'input, textarea, [contenteditable="true"], nav, header, [role="navigation"]';

    function element(node) {
        return node instanceof Element ? node : (node?.parentElement ?? null);
    }

    function replyHolding(node) {
        return element(node)?.closest('[data-reply-id], .cell[id^="r_"]') ?? null;
    }

    // The reply entry owns its target, so a range left on screen never feeds it.
    const selection = intent === 'parent' || intent === 'reply' ? null : window.getSelection();
    const copied =
        selection && !selection.isCollapsed
            ? String(selection.toString()).replace(/\r\n?/gu, '\n').trim()
            : '';
    const marked = copied.slice(0, 20_000);
    const anchor = element(selection?.anchorNode);
    const focusNode = selection?.focusNode ?? selection?.anchorNode;
    const focus = element(focusNode);
    const selectedReply = replyHolding(selection?.anchorNode);
    // A marked range names a reply only while both ends stay inside it and outside the frame.
    const oneReply =
        Boolean(marked) &&
        selectedReply !== null &&
        selectedReply === replyHolding(focusNode) &&
        !anchor?.closest(fields) &&
        !focus?.closest(fields);
    // The marked range alone names a reply, so a toolbar read stays on the topic despite #r_58.
    const replyElement = oneReply ? selectedReply : null;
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
    const topicElement = document.querySelector('.topic_content');
    // A whole-reply read touches the page text the user pointed at, and nothing else.
    const body = intent === 'reply' ? '' : (topicElement?.innerText ?? '');
    const topicText = String(body).replace(/\r\n?/gu, '\n').trim();
    // A range no reply holds is an excerpt only while the topic body contains both its ends.
    const oneTopic =
        Boolean(marked) &&
        !oneReply &&
        topicElement !== null &&
        topicElement.contains(anchor) &&
        topicElement.contains(focus) &&
        !anchor?.closest(fields) &&
        !focus?.closest(fields);
    const oneObject = oneReply || oneTopic;
    // Only the isolated world's own hand-off may name the reply, and it answers once.
    const held = intent === 'reply' ? (window.__touchaiReply?.take?.(token, 'v2ex') ?? null) : null;
    const replyRoot = held?.ok ? held.root : null;
    const consumed =
        replyRoot && /^\d+$/u.test(String(held.identity.id ?? ''))
            ? String(held.identity.id)
            : null;
    const reply = consumed
        ? {
              id: consumed,
              body: replyRoot.querySelector('.reply_content')?.innerText ?? '',
              author: replyRoot.querySelector('a[href^="/member/"]')?.textContent?.trim() ?? null,
          }
        : null;
    return {
        url: location.href,
        title,
        body: body.trim(),
        author: null,
        selectionText: oneObject ? marked : '',
        // The real normalized length, so a copy cut at the bound is never the whole range.
        selectionChars: oneObject ? copied.length : 0,
        topicText,
        replyId,
        replyBody: replyBody.trim(),
        replyAuthor,
        selectionInvalid: intent !== 'parent' && Boolean(marked) && !oneObject,
        topicId: match?.[1] ?? null,
        reply,
        replyReason: intent === 'reply' ? (held?.reason ?? 'no-slot') : null,
    };
}
