// Copyright (c) 2026. 千诚. Licensed under GPL v3

import {
    clean,
    firstLine,
    requireFullBody,
    requireReply,
    requireTitle,
    resolveSelection,
    stableKey,
} from './capture.js';
import { CaptureError } from './protocol.js';

const LINUX_DO_TOPIC =
    /^https:\/\/linux\.do\/t\/(?:(\d+)(?:\/(\d+))?|[^/]+\/(\d+)(?:\/(\d+))?)\/?(?:[?#].*)?$/u;

/**
 * Identity comes from the topic id and the server-rendered post number, never from
 * the displayed floor or the page title.
 */
export function locateLinuxDo(url, focusedPostNumber = null) {
    const match = String(url ?? '').match(LINUX_DO_TOPIC);
    if (!match) return null;
    const topicId = match[1] ?? match[3];
    const postNumber = Number(focusedPostNumber ?? match[2] ?? match[4] ?? 0);
    if (!Number.isSafeInteger(postNumber) || postNumber < 0) return null;
    const target = postNumber > 0 ? `post:${postNumber}/whole` : 'topic/whole';
    const openUrl =
        postNumber > 0
            ? `https://linux.do/t/${topicId}/${postNumber}`
            : `https://linux.do/t/${topicId}`;
    return {
        site_instance: 'linux.do',
        object_key: `topic:${topicId}`,
        target_key: target,
        open_url: openUrl,
        open_precision: 'exact',
        coverage: 'full',
        post_number: postNumber || null,
    };
}

/**
 * Convert the page snapshot returned by the injected reader into the capture payload.
 * Selection text is an excerpt with its own selector; it never becomes the whole body.
 */
export function captureLinuxDo(snapshot, selectionText = '', options = {}) {
    const location = locateLinuxDo(
        snapshot?.url,
        snapshot?.selectedPostNumber ?? snapshot?.focusedPostNumber
    );
    if (!location) throw new CaptureError('unsupported-page');

    if (options.intent === 'reply') {
        const reply = requireReply(snapshot, options);
        const number = /^\d+$/u.test(String(reply.id ?? '')) ? String(reply.id) : null;
        const anchored = number ? locateLinuxDo(snapshot.url, number) : null;
        if (!anchored) throw new CaptureError('no-reply-target');
        const body = requireFullBody(reply.body);
        return {
            ...anchored,
            title: requireTitle(snapshot?.title, firstLine(body)),
            author: clean(reply.author, 200) || null,
            body,
            body_origin: '作者原文',
            content_hash: null,
            note: null,
            selector_kind: 'post',
            selector_value: number,
        };
    }

    if (options.intent === 'favorite') {
        const favorite = snapshot?.favoritePost;
        const number = String(options?.reply?.id ?? '');
        if (!favorite || !number || String(favorite.id ?? '') !== number) {
            throw new CaptureError('no-reply-target');
        }
        const anchored = locateLinuxDo(snapshot.url, number);
        if (!anchored) throw new CaptureError('no-reply-target');
        const body = requireFullBody(favorite.body);
        return {
            ...anchored,
            title: requireTitle(snapshot?.title, firstLine(body)),
            author: clean(favorite.author, 200) || null,
            body,
            body_origin: '作者原文',
            content_hash: null,
            note: null,
            selector_kind: 'post',
            selector_value: number,
        };
    }

    const selection = resolveSelection(selectionText, snapshot, options.intent ?? null);

    const title = clean(snapshot.title, 500);
    if (!title) throw new CaptureError('missing-title');

    const body = selection || clean(snapshot.body);
    if (!body) throw new CaptureError('missing-body');

    // A selected passage on the topic page has no server floor anchor; keep it as an
    // explicit topic excerpt instead of claiming the first post.
    const excerptTarget = !location.post_number && selection;

    return {
        ...location,
        target_key: excerptTarget ? `excerpt:${stableKey(selection)}/whole` : location.target_key,
        open_precision: excerptTarget ? 'parent' : location.open_precision,
        title,
        author: clean(snapshot.author, 200) || null,
        body,
        body_origin: '作者原文',
        content_hash: null,
        note: null,
        selector_kind: selection ? 'quote' : location.post_number ? 'post' : 'topic',
        selector_value: selection || (location.post_number ? String(location.post_number) : null),
        coverage: selection ? 'excerpt' : location.coverage,
    };
}
