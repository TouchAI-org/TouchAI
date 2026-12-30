// Copyright (c) 2026. 千诚. Licensed under GPL v3

/**
 * The right-click reply entry. Only these four page shapes hold a whole reply with a server
 * identity, and each one needs the site origin the user already granted in the settings page.
 */
export const REPLY_MENU_ID = 'touchai-save-reply';
export const REPLY_MENU_TITLE = '保存这条回复到 TouchAI';
export const REPLY_SCRIPT = 'src/reply-target.js';
export const LINUX_DO_BOOKMARK_SCRIPT = 'src/linuxdo-bookmark.js';
export const X_BOOKMARK_SCRIPT = 'src/x-bookmark.js';
export const YOUTUBE_BOOKMARK_SCRIPT = 'src/youtube-bookmark.js';
export const V2EX_BOOKMARK_SCRIPT = 'src/v2ex-bookmark.js';
export const REPLY_TARGET_MESSAGE = 'touchai-reply-target';
export const REPLY_RESET_MESSAGE = 'touchai-reply-reset';
export const SITE_BOOKMARK_MESSAGE = 'touchai-site-bookmark-confirmed';
export const SITE_BOOKMARK_RESET_MESSAGE = 'touchai-site-bookmark-reset';

export const REPLY_SITES = [
    {
        key: 'linuxdo',
        origin: 'https://linux.do/*',
        menuPattern: 'https://linux.do/t/*',
        page: /^https:\/\/linux\.do\/t\/(?:\d+|[^/]+\/\d+)(?:[?#/].*)?$/u,
    },
    {
        key: 'nodeseek',
        origin: 'https://www.nodeseek.com/*',
        menuPattern: 'https://www.nodeseek.com/post-*',
        page: /^https:\/\/www\.nodeseek\.com\/post-\d+-\d+(?:[?#/].*)?$/u,
    },
    {
        key: 'v2ex',
        origin: 'https://www.v2ex.com/*',
        menuPattern: 'https://www.v2ex.com/t/*',
        page: /^https:\/\/www\.v2ex\.com\/t\/\d+(?:[?#/].*)?$/u,
    },
    {
        key: 'x',
        origin: 'https://x.com/*',
        menuPattern: 'https://x.com/*/status/*',
        page: /^https:\/\/x\.com\/[^/]+\/status\/\d+(?:[?#/].*)?$/u,
    },
];

export const REPLY_MENU_PATTERNS = REPLY_SITES.map((site) => site.menuPattern);

export const YOUTUBE_BOOKMARK_SITE = Object.freeze({
    key: 'youtube',
    site: 'youtube.com',
    origin: 'https://www.youtube.com/*',
    matchPattern: 'https://www.youtube.com/watch*',
    page: /^https:\/\/www[.]youtube[.]com\/watch(?:[?].*)?$/u,
});

export const PAGE_SCRIPT_SITES = Object.freeze([...REPLY_SITES, YOUTUBE_BOOKMARK_SITE]);

export function replySiteByKey(key) {
    return REPLY_SITES.find((site) => site.key === key) ?? null;
}

/** A page the user clicked on, judged by its real URL rather than by what a message claims. */
export function replySiteFor(url) {
    return REPLY_SITES.find((site) => site.page.test(String(url ?? ''))) ?? null;
}

export function replyRegistrationId(key) {
    return `touchai-reply-${key}`;
}

export function siteScriptRegistrationId(key) {
    return key === 'youtube' ? 'touchai-site-bookmark-youtube' : replyRegistrationId(key);
}

export function siteScriptRegistrationShape(site) {
    if (site.key !== 'youtube') return REPLY_REGISTRATION_SHAPE(site);
    return {
        id: siteScriptRegistrationId(site.key),
        matches: [site.matchPattern],
        js: [YOUTUBE_BOOKMARK_SCRIPT],
        runAt: 'document_start',
        allFrames: false,
        world: 'ISOLATED',
    };
}

/** The whole reply is read in the top frame only, and never in the page's own world. */
export function REPLY_REGISTRATION_SHAPE(site) {
    if (site.key === 'v2ex') {
        return {
            id: replyRegistrationId(site.key),
            matches: [site.origin],
            js: [REPLY_SCRIPT, V2EX_BOOKMARK_SCRIPT],
            runAt: 'document_start',
            allFrames: false,
            world: 'ISOLATED',
        };
    }
    return {
        id: replyRegistrationId(site.key),
        matches: [site.origin],
        js:
            site.key === 'linuxdo'
                ? [REPLY_SCRIPT, LINUX_DO_BOOKMARK_SCRIPT]
                : site.key === 'x'
                  ? [REPLY_SCRIPT, X_BOOKMARK_SCRIPT]
                  : [REPLY_SCRIPT],
        runAt: 'document_start',
        allFrames: false,
        world: 'ISOLATED',
    };
}

/** Origin and path must agree, so a document cannot speak for another page. */
export function sameReplyPage(left, right) {
    try {
        const a = new URL(String(left ?? ''));
        const b = new URL(String(right ?? ''));
        return a.origin === b.origin && a.pathname === b.pathname;
    } catch {
        return false;
    }
}
