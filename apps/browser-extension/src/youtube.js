// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { clean, formatTime, parseSeconds, requireTitle } from './capture.js';
import { CaptureError } from './protocol.js';

/** Normalize every watch, Shorts, live and short-link form to one video identity. */
export function locateYouTube(url) {
    let parsed;
    try {
        parsed = new URL(String(url ?? ''));
    } catch {
        return null;
    }
    if (!/^(?:www\.)?(?:youtube\.com|youtu\.be)$/u.test(parsed.hostname)) return null;
    let videoId;
    if (parsed.hostname === 'youtu.be') {
        videoId = parsed.pathname.split('/')[1] ?? null;
    } else if (parsed.pathname === '/watch') {
        videoId = parsed.searchParams.get('v');
    } else {
        const match = parsed.pathname.match(/^\/(?:shorts|live|embed)\/([^/?#]+)/u);
        videoId = match?.[1] ?? null;
    }
    if (!videoId || !/^[\w-]{6,32}$/u.test(videoId)) return null;
    const startSeconds =
        parseSeconds(parsed.searchParams.get('t')) ||
        parseSeconds(parsed.searchParams.get('start'));
    return { videoId, startSeconds };
}

function watchUrl(videoId, startSeconds = 0) {
    const base = `https://www.youtube.com/watch?v=${videoId}`;
    return startSeconds > 0 ? `${base}&t=${Math.trunc(startSeconds)}s` : base;
}

/**
 * The toolbar saves the video; a current/share time saves a separate time note. Comments,
 * queues, likes and an open Save dialog are never treated as a saved video.
 */
export function captureYouTube(snapshot, selectionText = '', options = {}) {
    const location = locateYouTube(snapshot?.url);
    if (!location) throw new CaptureError('unsupported-page');
    if (clean(selectionText || snapshot?.selectionText)) {
        // A comment or description selection is not an authorised subtitle or a time note.
        throw new CaptureError('unsupported-selection');
    }

    const videoTitle = requireTitle(snapshot?.title);
    const author = clean(snapshot?.author, 200) || null;
    const playerSeconds = Number(snapshot?.timeSeconds ?? 0);
    const timeSeconds =
        options.time && Number.isFinite(playerSeconds) && playerSeconds > 0
            ? Math.trunc(playerSeconds)
            : location.startSeconds;
    const description = clean(snapshot?.body);
    const base = {
        site_instance: 'youtube.com',
        object_key: `video:${location.videoId}`,
        author,
        body_origin: description ? '视频说明' : null,
        content_hash: null,
        note: null,
    };

    if (timeSeconds > 0) {
        return {
            ...base,
            target_key: `time:${timeSeconds}/whole`,
            title: `${formatTime(timeSeconds)} · ${videoTitle}`,
            body: null,
            coverage: 'pointer',
            open_url: watchUrl(location.videoId, timeSeconds),
            open_precision: 'exact',
            selector_kind: 'time',
            selector_value: String(timeSeconds),
        };
    }

    return {
        ...base,
        target_key: 'video/whole',
        title: videoTitle,
        body: description || null,
        coverage: description ? 'full' : 'pointer',
        open_url: watchUrl(location.videoId),
        open_precision: 'exact',
        selector_kind: 'video',
        selector_value: null,
    };
}

/**
 * Injected into the page. Reads only the visible title, channel, description and the
 * current player time; it never reads media streams, captions or private player objects.
 */
export function readYouTubePage() {
    const selection = window.getSelection();
    const selectionText =
        selection && !selection.isCollapsed ? selection.toString().trim().slice(0, 20_000) : '';
    const title =
        document.querySelector('ytd-watch-metadata h1')?.textContent?.trim() ||
        document.querySelector('ytd-video-primary-info-renderer h1')?.textContent?.trim() ||
        document.title.replace(/\s*-\s*YouTube\s*$/u, '').trim();
    const author =
        document.querySelector('#owner #channel-name a, ytd-channel-name a')?.textContent?.trim() ??
        null;
    const body =
        document.querySelector('#description-inline-expander')?.innerText ??
        document.querySelector('#description')?.innerText ??
        '';
    const player = document.querySelector('#movie_player');
    const video = player?.querySelector('video') ?? document.querySelector('video');
    const blocked =
        Boolean(player?.classList.contains('ad-showing')) ||
        Boolean(document.querySelector('.ytp-live-badge:not([hidden])')) ||
        !Number.isFinite(video?.duration);
    return {
        url: location.href,
        title,
        author,
        body: body.trim(),
        selectionText,
        timeSeconds: blocked ? null : Number(video?.currentTime ?? 0),
    };
}
