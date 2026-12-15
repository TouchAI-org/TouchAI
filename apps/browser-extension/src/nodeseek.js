// Copyright (c) 2026. 千诚. Licensed under GPL v3

import {
    clean,
    firstLine,
    requireBody,
    requireFullBody,
    requireReply,
    requireTitle,
    resolveSelection,
    sameTopicUrl,
    stableKey,
} from './capture.js';
import { CaptureError } from './protocol.js';

const NODESEEK_TOPIC = /^https:\/\/(?:www\.)?nodeseek\.com\/post-(\d+)-(\d+)(?:[/?#].*)?$/u;
const NODESEEK_ANY_TOPIC = /^https:\/\/(?:www\.)?nodeseek\.com\/post-(\d+)-\d+/u;

export function locateNodeSeek(url) {
    const match = String(url ?? '').match(NODESEEK_TOPIC);
    if (!match) return null;
    return { topicId: match[1], page: match[2] };
}

function pageUrl(topicId, page) {
    return `https://www.nodeseek.com/post-${topicId}-${page}`;
}

/**
 * A floor link is used only when the page itself exposes one for the same topic. Without
 * it the saved object is an explicit excerpt of the topic, never a guessed floor number.
 */
export function captureNodeSeek(snapshot, selectionText = '', options = {}) {
    const location = locateNodeSeek(snapshot?.url);
    if (!location) throw new CaptureError('unsupported-page');

    if (options.intent === 'reply') {
        const reply = requireReply(snapshot, options);
        const link = sameTopicUrl(reply.permalink, snapshot.url, NODESEEK_ANY_TOPIC);
        const linkPlace = locateNodeSeek(link);
        const fragment = link ? new URL(link).hash.replace(/^#/u, '') : '';
        // The floor must carry its own link on this very page, or nothing is saved.
        if (
            !link ||
            !fragment ||
            linkPlace?.topicId !== location.topicId ||
            linkPlace?.page !== location.page ||
            String(reply.topic ?? '') !== location.topicId ||
            String(reply.fragment ?? '') !== fragment
        ) {
            throw new CaptureError('no-reply-target');
        }
        const body = requireFullBody(reply.body);
        return {
            site_instance: 'nodeseek.com',
            object_key: `post:${location.topicId}`,
            target_key: `floor:${fragment}/whole`,
            title: requireTitle(snapshot?.title, firstLine(body)),
            author: clean(reply.author, 200) || null,
            body,
            body_origin: '作者原文',
            content_hash: null,
            note: null,
            coverage: 'full',
            open_url: link,
            open_precision: 'exact',
            selector_kind: 'floor',
            selector_value: fragment,
        };
    }

    const selection = resolveSelection(selectionText, snapshot, options.intent ?? null);
    const title = requireTitle(snapshot?.title, firstLine(selection), firstLine(snapshot?.body));
    const author = clean(snapshot?.author, 200) || null;

    if (selection) {
        const candidate = sameTopicUrl(snapshot?.floorUrl, snapshot.url, NODESEEK_ANY_TOPIC);
        const floorUrl =
            candidate && new URL(candidate).pathname.startsWith(`/post-${location.topicId}-`)
                ? candidate
                : null;
        const fragment = floorUrl ? new URL(floorUrl).hash.replace(/^#/u, '') : '';
        if (floorUrl && fragment) {
            return {
                site_instance: 'nodeseek.com',
                object_key: `post:${location.topicId}`,
                target_key: `floor:${fragment}/whole`,
                title,
                author: clean(snapshot?.floorAuthor, 200) || author,
                body: selection,
                body_origin: '作者原文',
                content_hash: null,
                note: null,
                coverage: 'excerpt',
                open_url: floorUrl,
                open_precision: 'exact',
                selector_kind: 'quote',
                selector_value: selection,
            };
        }
        return {
            site_instance: 'nodeseek.com',
            object_key: `post:${location.topicId}`,
            target_key: `excerpt:${stableKey(selection)}/whole`,
            title,
            author,
            body: selection,
            body_origin: '作者原文',
            content_hash: null,
            note: null,
            coverage: 'excerpt',
            open_url: pageUrl(location.topicId, location.page),
            open_precision: 'parent',
            selector_kind: 'quote',
            selector_value: selection,
        };
    }

    return {
        site_instance: 'nodeseek.com',
        object_key: `post:${location.topicId}`,
        target_key: 'topic/whole',
        title,
        author,
        body: requireBody(snapshot?.body),
        body_origin: '作者原文',
        content_hash: null,
        note: null,
        coverage: 'full',
        open_url: pageUrl(location.topicId, location.page),
        open_precision: 'exact',
        selector_kind: 'topic',
        selector_value: null,
    };
}

/**
 * Injected into the page. Reads the visible topic or the floor under the current selection
 * and returns its own link when the site exposes one.
 * The save entry decides whether a page selection may be read at all.
 */
export function readNodeSeekPage(intent, token) {
    const match = location.pathname.match(/^\/post-(\d+)-(\d+)/u);
    const fields = 'input, textarea, [contenteditable="true"], nav, header, [role="navigation"]';

    function element(node) {
        return node instanceof Element ? node : (node?.parentElement ?? null);
    }

    function floorHolding(node) {
        const current = element(node);
        return (
            current?.closest(
                '.content-item[data-comment-id], .discussion-item, .floor-item, [id^="floor"]'
            ) ??
            current?.closest('article') ??
            null
        );
    }

    function authorOf(floor) {
        return (
            floor?.querySelector('a.author-name')?.textContent?.trim() ||
            floor
                ?.querySelector('a[href*="/space/"], a[href*="/user/"], a[href*="/member/"]')
                ?.textContent?.trim() ||
            null
        );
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
    const floorElement = floorHolding(selection?.anchorNode);
    // A marked range names a floor only while both ends stay inside it and outside the frame.
    const oneFloor =
        Boolean(marked) &&
        floorElement !== null &&
        floorElement === floorHolding(focusNode) &&
        !anchor?.closest(fields) &&
        !focus?.closest(fields);
    const floorLink = oneFloor
        ? (floorElement.querySelector('.floor-link-wrapper a.floor-link')?.href ??
          floorElement.querySelector('a.floor-link-wrapper')?.href ??
          null)
        : null;
    const title =
        document.querySelector('h1')?.textContent?.trim() ??
        document.querySelector('.post-title')?.textContent?.trim() ??
        document.title.replace(/\s*-\s*NodeSeek\s*$/u, '').trim();
    // A whole-reply read touches the page text the user pointed at, and nothing else.
    const body =
        intent === 'reply'
            ? ''
            : (document.querySelector('.post-content')?.innerText ??
              document.querySelector('.discussion-content')?.innerText ??
              '');
    const floorBody =
        floorElement?.querySelector('.discussion-content, .post-content')?.innerText?.trim() ?? '';
    const floorAuthor = authorOf(floorElement);
    // Only the isolated world's own hand-off may name the floor, and it answers once.
    const held =
        intent === 'reply' ? (window.__touchaiReply?.take?.(token, 'nodeseek') ?? null) : null;
    const replyRoot = held?.ok ? held.root : null;
    const reply = replyRoot
        ? {
              id: String(held.identity.fragment ?? ''),
              fragment: String(held.identity.fragment ?? ''),
              topic: String(held.identity.topic ?? ''),
              permalink: held.identity.permalink,
              body: replyRoot.querySelector('.discussion-content, .post-content')?.innerText ?? '',
              author: authorOf(replyRoot),
          }
        : null;
    return {
        url: location.href,
        title,
        body: body.trim(),
        author: null,
        selectionText: oneFloor ? marked : '',
        // The real normalized length, so a copy cut at the bound is never the whole range.
        selectionChars: oneFloor ? copied.length : 0,
        floorUrl: floorLink,
        floorBody,
        floorAuthor,
        selectionInvalid: intent !== 'parent' && Boolean(marked) && !oneFloor,
        topicId: match?.[1] ?? null,
        reply,
        replyReason: intent === 'reply' ? (held?.reason ?? 'no-slot') : null,
    };
}
