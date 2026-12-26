// Copyright (c) 2026. 千诚. Licensed under GPL v3

(function installTouchAIXBookmarkWatcher() {
    const SLOT = '__touchaiXBookmarkWatcher';
    const CONFIRMED_MESSAGE = 'touchai-site-bookmark-confirmed';
    const RESET_MESSAGE = 'touchai-site-bookmark-reset';
    const STATUS_PATH = /^\/[^/]+\/status\/(\d+)\/?$/u;
    const CONFIRM_DELAY_MS = 400;

    if (window[SLOT] || location.origin !== 'https://x.com') return;
    const pageMatch = location.pathname.match(STATUS_PATH);
    if (!pageMatch) return;

    let pending = null;
    let observer = null;
    let expiry = null;
    let confirmation = null;

    function statusIdFromLink(link) {
        return link?.href.match(/\/status\/(\d+)/u)?.[1] ?? null;
    }

    function cardForStatus(statusId) {
        const link = [...document.querySelectorAll('a[href*="/status/"]')].find(
            (candidate) => statusIdFromLink(candidate) === statusId
        );
        return (
            link?.closest('[data-testid="tweet"]') ??
            link?.closest('li') ??
            link?.closest('article') ??
            null
        );
    }

    function cardHasStatus(card, statusId) {
        return [...(card?.querySelectorAll('a[href*="/status/"]') ?? [])].some(
            (link) => statusIdFromLink(link) === statusId
        );
    }

    function isBookmarkControl(button) {
        return /bookmark|书签|收藏/iu.test(
            [
                button?.getAttribute('data-testid'),
                button?.getAttribute('aria-label'),
                button?.title,
            ].join(' ')
        );
    }

    function isBookmarked(button) {
        const testId = button?.getAttribute('data-testid') ?? '';
        const pressed = button?.getAttribute('aria-pressed');
        if (pressed === 'true' || testId === 'removeBookmark') return true;
        if (pressed === 'false') return false;
        return /remove bookmark|unbookmark|bookmarked|\bsaved\b|已加入书签|已收藏|取消收藏|移除书签/iu.test(
            [testId, button?.getAttribute('aria-label'), button?.title].join(' ')
        );
    }

    function savedButton(card) {
        return (
            [...(card?.querySelectorAll('button, [role="button"]') ?? [])].find(
                (button) => isBookmarkControl(button) && isBookmarked(button)
            ) ?? null
        );
    }

    function clearPending() {
        pending = null;
        observer?.disconnect();
        observer = null;
        if (expiry !== null) window.clearTimeout(expiry);
        if (confirmation !== null) window.clearTimeout(confirmation);
        expiry = null;
        confirmation = null;
    }

    function confirmPending() {
        confirmation = null;
        const candidate = pending;
        if (!candidate) return;

        if (location.href !== candidate.url) {
            clearPending();
            return;
        }

        const card = cardForStatus(candidate.objectId);
        if (!card || !savedButton(card)) return;

        const message = {
            type: CONFIRMED_MESSAGE,
            site: 'x.com',
            objectId: candidate.objectId,
            url: candidate.url,
            candidateId: crypto.randomUUID(),
        };
        clearPending();
        try {
            const result = chrome.runtime.sendMessage(message);
            if (result && typeof result.catch === 'function') void result.catch(() => {});
        } catch {
            // A missing extension receiver cannot turn this site action into a second attempt.
        }
    }

    function scheduleConfirmation() {
        if (confirmation !== null) return;
        confirmation = window.setTimeout(confirmPending, CONFIRM_DELAY_MS);
    }

    function clickedBookmark(event) {
        if (!event.isTrusted || !(event.target instanceof Element)) return;
        const button = event.target.closest('button, [role="button"]');
        const card =
            button?.closest('[data-testid="tweet"]') ??
            button?.closest('li') ??
            button?.closest('article') ??
            null;
        if (!button || !card || !isBookmarkControl(button) || isBookmarked(button)) return;
        if (!cardHasStatus(card, pageMatch[1])) return;

        const objectId = pageMatch[1];
        if (pending?.button === button) {
            clearPending();
            return;
        }
        clearPending();

        pending = { button, objectId, url: location.href };
        observer = new MutationObserver(scheduleConfirmation);
        observer.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['aria-label', 'aria-pressed', 'data-testid'],
            childList: true,
            subtree: true,
        });
        expiry = window.setTimeout(clearPending, 20_000);
    }

    document.addEventListener('click', clickedBookmark, { capture: true, passive: true });
    window.addEventListener('pagehide', clearPending);
    window.addEventListener('hashchange', clearPending);
    window.addEventListener('popstate', clearPending);
    chrome.runtime.onMessage.addListener((message) => {
        if (message?.type === RESET_MESSAGE && message.site === 'x.com') clearPending();
    });
    window[SLOT] = { clear: clearPending };
})();
