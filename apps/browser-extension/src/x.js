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

const X_STATUS = /^https:\/\/(?:www\.)?x\.com\/([^/]+)\/status\/(\d+)(?:[/?#].*)?$/u;
const X_ARTICLE =
    /^https:\/\/(?:www\.)?x\.com\/(?:i\/article\/(\d+)|([^/]+)\/article\/(\d+))(?:[/?#].*)?$/u;

export function locateX(url) {
    const status = String(url ?? '').match(X_STATUS);
    if (status) {
        const [, handle, statusId] = status;
        return {
            kind: 'status',
            id: statusId,
            handle: handle === 'i' ? null : handle,
            openUrl:
                handle === 'i'
                    ? `https://x.com/i/status/${statusId}`
                    : `https://x.com/${handle}/status/${statusId}`,
        };
    }
    const article = String(url ?? '').match(X_ARTICLE);
    if (article) {
        const [, bareId, handle, handleId] = article;
        const id = bareId ?? handleId;
        return {
            kind: 'article',
            id,
            handle: handle && handle !== 'i' ? handle : null,
            openUrl:
                handle && handle !== 'i'
                    ? `https://x.com/${handle}/article/${id}`
                    : `https://x.com/i/article/${id}`,
        };
    }
    return null;
}

function statusOpenUrl(handle, statusId) {
    return handle
        ? `https://x.com/${handle}/status/${statusId}`
        : `https://x.com/i/status/${statusId}`;
}

/**
 * Save one status or one explicit excerpt inside it. A selected reply or quoted post uses
 * its own status card and never the whole feed or the first post in the thread.
 */
export function captureX(snapshot, selectionText = '', options = {}) {
    const location = locateX(snapshot?.url);
    if (!location) throw new CaptureError('unsupported-page');

    if (options.intent === 'reply') {
        const reply = requireReply(snapshot, options);
        const replyId = /^\d+$/u.test(String(reply.id ?? '')) ? String(reply.id) : null;
        if (!replyId) throw new CaptureError('no-reply-target');
        const body = requireFullBody(reply.body);
        const handle = clean(reply.handle, 100) || location.handle;
        return {
            site_instance: 'x.com',
            object_key: `status:${replyId}`,
            target_key: 'post/whole',
            title: requireTitle(firstLine(body)),
            // The card's own byline signs it; the thread's first author never does.
            author: clean(reply.author, 200) || null,
            body,
            body_origin: '作者原文',
            content_hash: null,
            note: null,
            coverage: 'full',
            open_url:
                replyId === location.id
                    ? location.openUrl
                    : statusOpenUrl(handle === 'i' ? null : handle, replyId),
            open_precision: 'exact',
            selector_kind: 'post',
            selector_value: replyId,
        };
    }

    const selection = resolveSelection(selectionText, snapshot, options.intent ?? null);
    // A quoted or reply card is only an identity while the user asked to save that passage.
    const selectedStatusId =
        selection && /^\d+$/u.test(String(snapshot?.selectedStatusId ?? ''))
            ? String(snapshot.selectedStatusId)
            : null;
    const handle = clean(snapshot?.selectedHandle, 100) || location.handle;
    // A reply carries its own byline; the thread's first author must never sign it.
    const author =
        clean(selectedStatusId ? snapshot?.selectedAuthor : snapshot?.author, 200) || null;

    if (location.kind === 'article') {
        const title = requireTitle(
            snapshot?.title && snapshot.title !== 'X' ? snapshot.title : '',
            firstLine(selection),
            firstLine(snapshot?.body)
        );
        if (selection) {
            return {
                site_instance: 'x.com',
                object_key: `article:${location.id}`,
                target_key: `excerpt:${stableKey(selection)}/whole`,
                title,
                author,
                body: selection,
                body_origin: '作者原文',
                content_hash: null,
                note: null,
                coverage: 'excerpt',
                open_url: location.openUrl,
                open_precision: 'parent',
                selector_kind: 'quote',
                selector_value: selection,
            };
        }
        return {
            site_instance: 'x.com',
            object_key: `article:${location.id}`,
            target_key: 'article/whole',
            title,
            author,
            body: requireBody(snapshot?.body),
            body_origin: '作者原文',
            content_hash: null,
            note: null,
            coverage: 'full',
            open_url: location.openUrl,
            open_precision: 'exact',
            selector_kind: 'article',
            selector_value: null,
        };
    }

    if (selection && !selectedStatusId) throw new CaptureError('unsupported-selection');
    const statusId = selectedStatusId ?? location.id;
    const openUrl =
        selectedStatusId && selectedStatusId !== location.id
            ? statusOpenUrl(handle, statusId)
            : location.openUrl;
    const title = requireTitle(
        firstLine(selection),
        firstLine(snapshot?.body),
        snapshot?.title && snapshot.title !== 'X' ? snapshot.title : ''
    );

    if (selection) {
        return {
            site_instance: 'x.com',
            object_key: `status:${statusId}`,
            target_key: `excerpt:${stableKey(selection)}/whole`,
            title,
            author,
            body: selection,
            body_origin: '作者原文',
            content_hash: null,
            note: null,
            coverage: 'excerpt',
            open_url: openUrl,
            open_precision: 'exact',
            selector_kind: 'quote',
            selector_value: selection,
        };
    }

    return {
        site_instance: 'x.com',
        object_key: `status:${statusId}`,
        target_key: 'post/whole',
        title,
        author,
        body: requireBody(snapshot?.body),
        body_origin: '作者原文',
        content_hash: null,
        note: null,
        coverage: 'full',
        open_url: openUrl,
        open_precision: 'exact',
        selector_kind: 'post',
        selector_value: statusId,
    };
}

// Chrome serializes this function without its module closure.
export function readXPage(intent, token) {
    const fields = 'input, textarea, [contenteditable="true"], nav, header, [role="navigation"]';

    function statusIdFromCard(card) {
        const link = card?.querySelector('a[href*="/status/"]')?.href ?? '';
        const match = link.match(/\/status\/(\d+)/u);
        return match?.[1] ?? null;
    }

    function authorText(node) {
        return node?.innerText?.replace(/\s+/gu, ' ').trim() ?? null;
    }

    function authorFromCard(card) {
        return authorText(card?.querySelector('[data-testid="User-Name"]'));
    }

    function handleFromCard(card) {
        const link = card?.querySelector('a[href*="/status/"]')?.href ?? '';
        return link.match(/x\.com\/([^/]+)\/status\//u)?.[1] ?? null;
    }

    function element(node) {
        return node instanceof Element ? node : (node?.parentElement ?? null);
    }

    function cardHolding(node) {
        return element(node)?.closest('[data-testid="tweet"], article, li') ?? null;
    }

    function bodyTextFromCard(card) {
        const body =
            card?.querySelector('[data-testid="tweetText"]') ??
            card?.querySelector('[lang][dir="auto"]') ??
            card?.querySelector('[dir="auto"]') ??
            card?.querySelector('[lang]');
        return body?.innerText ?? '';
    }

    const pathMatch = location.pathname.match(/^\/([^/]+)\/status\/(\d+)/u);
    const articleMatch = location.pathname.match(/^\/(?:i\/article|([^/]+)\/article)\/(\d+)/u);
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
    const selectedCard = cardHolding(selection?.anchorNode);
    // The marked range only names a card while both ends stay inside it and outside the frame.
    const oneCard =
        Boolean(marked) &&
        selectedCard !== null &&
        selectedCard === cardHolding(focusNode) &&
        !anchor?.closest(fields) &&
        !focus?.closest(fields);
    const wantedStatusId = pathMatch?.[2] ?? null;
    const cards = [...document.querySelectorAll('[data-testid="tweet"], article, li')];
    // A card other than the addressed one, including the first post of a feed, is never the text.
    const pathCard = wantedStatusId
        ? (cards.find((card) => statusIdFromCard(card) === wantedStatusId) ?? null)
        : null;
    // A whole-reply read touches the card the user pointed at, so no other text is opened.
    const body = intent === 'reply' || !pathCard ? '' : bodyTextFromCard(pathCard);
    const author = intent === 'reply' ? null : authorFromCard(pathCard);
    const articleRoot = document.querySelector('[data-testid="twitterArticleReadView"]');
    const articleBody = intent === 'reply' ? '' : (articleRoot?.innerText ?? '');
    // Only a byline the read view holds, and that is not some embedded card's, signs the article.
    const rootByline = articleRoot?.querySelector('[data-testid="User-Name"]') ?? null;
    const articleAuthor =
        intent === 'reply' || !rootByline || rootByline.closest('[data-testid="tweet"]') !== null
            ? null
            : authorText(rootByline);
    const title =
        intent === 'reply'
            ? ''
            : (document.querySelector('h1')?.textContent?.trim() ??
              document.title.replace(/\s*\/\s*X\s*$/u, '').trim());
    // Only the isolated world's own hand-off may name the card, and it answers once.
    const held = intent === 'reply' ? (window.__touchaiReply?.take?.(token, 'x') ?? null) : null;
    const replyRoot = held?.ok ? held.root : null;
    const link = replyRoot?.querySelector('a[href*="/status/"]')?.href ?? '';
    const reply = replyRoot
        ? {
              id: String(held.identity.id ?? ''),
              handle: String(held.identity.handle ?? '') || null,
              body: bodyTextFromCard(replyRoot),
              author:
                  replyRoot
                      .querySelector('[data-testid="User-Name"]')
                      ?.innerText?.replace(/\s+/gu, ' ')
                      .trim() ?? null,
              permalink: link,
          }
        : null;
    const replyReason = intent === 'reply' ? (held?.reason ?? 'no-slot') : null;

    if (articleMatch) {
        // An article passage needs both ends in the read view and neither in an embedded card.
        const oneArticle =
            Boolean(marked) &&
            articleRoot !== null &&
            articleRoot.contains(anchor) &&
            articleRoot.contains(focus) &&
            selectedCard === null &&
            cardHolding(focusNode) === null &&
            !anchor?.closest(fields) &&
            !focus?.closest(fields);
        return {
            url: location.href,
            title,
            // Nothing but the article body may stand in for an article the page has not rendered.
            body: articleBody.trim(),
            author: articleAuthor,
            selectionText: oneArticle ? marked : '',
            // The real normalized length, so a copy cut at the bound is never the whole range.
            selectionChars: oneArticle ? copied.length : 0,
            selectedStatusId: null,
            selectedHandle: null,
            selectionInvalid: intent !== 'parent' && Boolean(marked) && !oneArticle,
            kind: 'article',
            reply: null,
            replyReason,
        };
    }

    return {
        url: location.href,
        title: title === 'X' ? '' : title,
        body: body.trim(),
        author,
        selectionText: oneCard ? marked : '',
        // The real normalized length, so a copy cut at the bound is never the whole range.
        selectionChars: oneCard ? copied.length : 0,
        selectedStatusId: oneCard ? statusIdFromCard(selectedCard) : null,
        selectedHandle: oneCard ? handleFromCard(selectedCard) : null,
        selectedAuthor: oneCard ? authorFromCard(selectedCard) : null,
        statusId: statusIdFromCard(pathCard) ?? wantedStatusId,
        handle: pathMatch?.[1] && pathMatch[1] !== 'i' ? pathMatch[1] : null,
        kind: 'status',
        reply,
        replyReason,
    };
}
