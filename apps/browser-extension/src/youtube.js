// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { clean, formatTime, requireTitle, resolveSelection } from './capture.js';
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
    return { videoId };
}

function watchUrl(videoId, atSecond = null) {
    const base = `https://www.youtube.com/watch?v=${videoId}`;
    return atSecond === null ? base : `${base}&t=${atSecond}s`;
}

/**
 * The toolbar saves the whole video however the address is shared; only a moment note reads
 * the player. Comments, queues, likes and an open Save dialog are never a saved video.
 */
export function captureYouTube(snapshot, selectionText = '', options = {}) {
    const location = locateYouTube(snapshot?.url);
    if (!location) throw new CaptureError('unsupported-page');
    if (resolveSelection(selectionText, snapshot, options.intent ?? null)) {
        // A comment or description selection is not an authorised subtitle or a time note.
        throw new CaptureError('unsupported-selection');
    }

    const videoTitle = requireTitle(snapshot?.title);
    const author = clean(snapshot?.author, 200) || null;
    const description = clean(snapshot?.body);
    const base = {
        site_instance: 'youtube.com',
        object_key: `video:${location.videoId}`,
        author,
        body_origin: description ? '视频说明' : null,
        content_hash: null,
        note: null,
        open_precision: 'exact',
    };

    if (options.intent === 'parent') {
        return {
            ...base,
            target_key: 'video/whole',
            title: videoTitle,
            body: description || null,
            coverage: description ? 'full' : 'pointer',
            open_url: watchUrl(location.videoId),
            selector_kind: 'video',
            selector_value: null,
        };
    }

    if (options.intent === 'time') {
        // An ad, a live stream or a missing player reports no position; 0 is still a moment.
        const playerSeconds = snapshot?.timeSeconds;
        if (
            typeof playerSeconds !== 'number' ||
            !Number.isFinite(playerSeconds) ||
            playerSeconds < 0
        ) {
            throw new CaptureError('unsupported-selection');
        }
        const timeSeconds = Math.trunc(playerSeconds);
        return {
            ...base,
            target_key: `time:${timeSeconds}/whole`,
            title: `${formatTime(timeSeconds)} · ${videoTitle}`,
            body: null,
            coverage: 'pointer',
            open_url: watchUrl(location.videoId, timeSeconds),
            selector_kind: 'time',
            selector_value: String(timeSeconds),
        };
    }

    throw new CaptureError('unsupported-selection');
}

/**
 * Injected into the page. Reads only the visible title, channel, description and the
 * current player time; it never reads media streams, captions or private player objects.
 * YouTube saves no passage, so the page selection is not part of a capture at all.
 */
export function readYouTubePage() {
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
    // Only the player's own video is the addressed clock; a missing position is never zero.
    const video = player?.querySelector('video') ?? null;
    const seconds = video?.currentTime;
    const blocked =
        video === null ||
        player.classList.contains('ad-showing') ||
        Boolean(document.querySelector('.ytp-live-badge:not([hidden])')) ||
        typeof seconds !== 'number' ||
        !Number.isFinite(seconds) ||
        seconds < 0 ||
        !Number.isFinite(video.duration);
    return {
        url: location.href,
        title,
        author,
        body: body.trim(),
        timeSeconds: blocked ? null : seconds,
    };
}
