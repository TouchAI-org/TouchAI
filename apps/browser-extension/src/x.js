// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { clean, firstLine, requireBody, requireTitle, stableKey } from './capture.js';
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
export function captureX(snapshot, selectionText = '') {
    const location = locateX(snapshot?.url);
    if (!location) throw new CaptureError('unsupported-page');

    const selection = clean(selectionText || snapshot?.selectionText);
    const selectedStatusId = /^\d+$/u.test(String(snapshot?.selectedStatusId ?? ''))
        ? String(snapshot.selectedStatusId)
        : null;
    const handle = clean(snapshot?.selectedHandle, 100) || location.handle;
    const author = clean(snapshot?.author, 200) || null;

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

function statusIdFromCard(card) {
    const link = card?.querySelector('a[href*="/status/"]')?.href ?? '';
    const match = link.match(/\/status\/(\d+)/u);
    return match?.[1] ?? null;
}

function authorFromCard(card) {
    return (
        card?.querySelector('[data-testid="User-Name"]')?.innerText?.replace(/\s+/gu, ' ').trim() ??
        null
    );
}

/**
 * Injected into the page. On a status detail page it reads that card; when the user has
 * selected text it reads the card that actually contains the selection.
 */
export function readXPage() {
    const pathMatch = location.pathname.match(/^\/([^/]+)\/status\/(\d+)/u);
    const articleMatch = location.pathname.match(/^\/(?:i\/article|([^/]+)\/article)\/(\d+)/u);
    const selection = window.getSelection();
    const selectionText =
        selection && !selection.isCollapsed ? selection.toString().trim().slice(0, 20_000) : '';
    const anchor =
        selection?.anchorNode instanceof Element
            ? selection.anchorNode
            : selection?.anchorNode?.parentElement;
    const selectedCard = anchor?.closest('[data-testid="tweet"]') ?? null;
    const wantedStatusId = pathMatch?.[2] ?? null;
    const pathCard = wantedStatusId
        ? [...document.querySelectorAll('[data-testid="tweet"]')].find(
              (card) => statusIdFromCard(card) === wantedStatusId
          )
        : null;
    const card = selectedCard ?? pathCard ?? document.querySelector('[data-testid="tweet"]');
    const statusId = statusIdFromCard(card) ?? wantedStatusId;
    const body = card?.querySelector('[data-testid="tweetText"]')?.innerText ?? '';
    const author = authorFromCard(card);
    const articleRoot = document.querySelector('[data-testid="twitterArticleReadView"]');
    const articleBody = articleRoot?.innerText ?? '';
    const title =
        document.querySelector('h1')?.textContent?.trim() ??
        document.title.replace(/\s*\/\s*X\s*$/u, '').trim();

    if (articleMatch) {
        return {
            url: location.href,
            title,
            body: (articleBody || document.querySelector('main')?.innerText || '').trim(),
            author: authorFromCard(document.body),
            selectionText,
            selectedStatusId: null,
            selectedHandle: null,
            kind: 'article',
        };
    }

    return {
        url: location.href,
        title: title === 'X' ? '' : title,
        body: body.trim(),
        author,
        selectionText,
        selectedStatusId: selectedCard ? statusIdFromCard(selectedCard) : null,
        selectedHandle: selectedCard
            ? (selectedCard
                  .querySelector('a[href*="/status/"]')
                  ?.href?.match(/x\.com\/([^/]+)\/status\//u)?.[1] ?? null)
            : null,
        statusId,
        handle: pathMatch?.[1] && pathMatch[1] !== 'i' ? pathMatch[1] : null,
        kind: 'status',
    };
}
