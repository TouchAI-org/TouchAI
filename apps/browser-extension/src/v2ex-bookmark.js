// Copyright (c) 2026. TouchAI. Licensed under GPL v3

(function installTouchAIV2exBookmarkWatcher() {
    const SLOT = '__touchaiV2exBookmarkWatcher';
    const CONFIRMED_MESSAGE = 'touchai-site-bookmark-confirmed';
    const PENDING_KEY = 'touchai:v2ex:favorite-pending';
    const TOPIC_PATH = /^\/t\/(\d+)(?:[/?#].*)?$/u;
    const BOOKMARK_PATH = /^\/(favorite|unfavorite)\/topic\/(\d+)(?:[/?#].*)?$/u;
    const EXPIRY_MS = 20_000;

    if (window[SLOT] || location.origin !== 'https://www.v2ex.com') return;

    const topicMatch = location.pathname.match(TOPIC_PATH);
    if (!topicMatch) return;

    const topicId = topicMatch[1];
    const canonicalUrl = `https://www.v2ex.com/t/${topicId}`;
    let pending = readPending();
    let observer = null;
    let expiry = null;

    function readPending() {
        try {
            const value = JSON.parse(window.sessionStorage?.getItem(PENDING_KEY) ?? 'null');
            if (
                !value ||
                value.topicId !== topicId ||
                value.url !== canonicalUrl ||
                !/^[A-Za-z0-9_-]{1,64}$/u.test(String(value.candidateId ?? '')) ||
                !Number.isFinite(value.startedAt) ||
                Date.now() - value.startedAt > EXPIRY_MS
            ) {
                window.sessionStorage?.removeItem(PENDING_KEY);
                return null;
            }
            return value;
        } catch {
            return null;
        }
    }

    function writePending(value) {
        pending = value;
        try {
            window.sessionStorage?.setItem(PENDING_KEY, JSON.stringify(value));
        } catch {
            // The in-memory copy still covers a same-document response.
        }
    }

    function clearPending() {
        pending = null;
        observer?.disconnect();
        observer = null;
        if (expiry !== null) window.clearTimeout(expiry);
        expiry = null;
        try {
            window.sessionStorage?.removeItem(PENDING_KEY);
        } catch {
            // A storage failure cannot turn a confirmed click into a second attempt.
        }
    }

    function bookmarkState() {
        for (const link of document.querySelectorAll('a[href]')) {
            let parsed;
            try {
                parsed = new URL(link.href, location.href);
            } catch {
                continue;
            }
            const match = parsed.pathname.match(BOOKMARK_PATH);
            if (!match || match[2] !== topicId) continue;
            return { action: match[1], link };
        }
        return null;
    }

    function confirmPending() {
        if (!pending || pending.topicId !== topicId || pending.url !== canonicalUrl) {
            clearPending();
            return;
        }
        if (Date.now() - pending.startedAt > EXPIRY_MS) {
            clearPending();
            return;
        }
        if (bookmarkState()?.action !== 'unfavorite') return;

        const candidate = pending;
        clearPending();
        try {
            const result = globalThis.chrome.runtime.sendMessage({
                type: CONFIRMED_MESSAGE,
                site: 'v2ex.com',
                objectId: candidate.topicId,
                url: candidate.url,
                candidateId: candidate.candidateId,
            });
            if (result && typeof result.catch === 'function') void result.catch(() => {});
        } catch {
            // A missing extension receiver cannot turn this site action into a second attempt.
        }
    }

    function clickedBookmark(event) {
        if (!event.isTrusted || !(event.target instanceof Element)) return;
        const link = event.target.closest('a[href]');
        if (!link) return;
        let parsed;
        try {
            parsed = new URL(link.href, location.href);
        } catch {
            return;
        }
        const match = parsed.pathname.match(BOOKMARK_PATH);
        if (!match || match[1] !== 'favorite' || match[2] !== topicId) return;

        clearPending();
        const candidateId = crypto.randomUUID();
        writePending({
            topicId,
            url: canonicalUrl,
            candidateId,
            startedAt: Date.now(),
        });
        observer = new MutationObserver(confirmPending);
        observer.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['href'],
            childList: true,
            subtree: true,
        });
        expiry = window.setTimeout(clearPending, EXPIRY_MS);
        window.setTimeout(confirmPending, 0);
    }

    document.addEventListener('click', clickedBookmark, { capture: true, passive: true });
    if (pending) {
        observer = new MutationObserver(confirmPending);
        observer.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['href'],
            childList: true,
            subtree: true,
        });
        expiry = window.setTimeout(clearPending, EXPIRY_MS);
        window.setTimeout(confirmPending, 0);
    }
    window.addEventListener('pagehide', () => {
        // Keep the session marker across the site's full-page favorite redirect.
    });
    window[SLOT] = { clear: clearPending };
})();
