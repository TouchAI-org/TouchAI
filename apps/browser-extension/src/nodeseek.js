// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { clean, firstLine, requireBody, requireTitle, sameTopicUrl, stableKey } from './capture.js';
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
export function captureNodeSeek(snapshot, selectionText = '') {
    const location = locateNodeSeek(snapshot?.url);
    if (!location) throw new CaptureError('unsupported-page');

    const selection = clean(selectionText || snapshot?.selectionText);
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
 */
export function readNodeSeekPage() {
    const match = location.pathname.match(/^\/post-(\d+)-(\d+)/u);
    const selection = window.getSelection();
    const selectionText =
        selection && !selection.isCollapsed ? selection.toString().trim().slice(0, 20_000) : '';
    const anchor =
        selection?.anchorNode instanceof Element
            ? selection.anchorNode
            : selection?.anchorNode?.parentElement;
    const floorElement =
        anchor?.closest('.discussion-item, .floor-item, [id^="floor"]') ??
        anchor?.closest('article') ??
        null;
    const floorLink =
        floorElement?.querySelector('a.floor-link-wrapper')?.href ??
        floorElement?.querySelector('a[href*="#"]')?.href ??
        null;
    const title =
        document.querySelector('h1')?.textContent?.trim() ??
        document.querySelector('.post-title')?.textContent?.trim() ??
        document.title.replace(/\s*-\s*NodeSeek\s*$/u, '').trim();
    const body =
        document.querySelector('.post-content')?.innerText ??
        document.querySelector('.discussion-content')?.innerText ??
        '';
    const floorBody =
        floorElement?.querySelector('.discussion-content, .post-content')?.innerText?.trim() ?? '';
    const floorAuthor =
        floorElement
            ?.querySelector('a[href*="/space/"], a[href*="/user/"], a[href*="/member/"]')
            ?.textContent?.trim() ?? null;
    return {
        url: location.href,
        title,
        body: body.trim(),
        author: null,
        selectionText,
        floorUrl: floorLink,
        floorBody,
        floorAuthor,
        topicId: match?.[1] ?? null,
    };
}
