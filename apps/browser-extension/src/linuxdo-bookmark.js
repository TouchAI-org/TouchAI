// Copyright (c) 2026. 鍗冭瘹. Licensed under GPL v3

(function installTouchAILinuxDoBookmarkWatcher() {
    const SLOT = '__touchaiLinuxDoBookmarkWatcher';
    const CONFIRMED_MESSAGE = 'touchai-linuxdo-bookmark-confirmed';
    const RESET_MESSAGE = 'touchai-linuxdo-bookmark-reset';
    const TOPIC_PATH = /^\/t\/(?:(?:\d+)(?:\/\d+)?|[^/]+\/\d+(?:\/\d+)?)\/?$/u;

    if (
        window[SLOT] ||
        location.origin !== 'https://linux.do' ||
        !TOPIC_PATH.test(location.pathname)
    ) {
        return;
    }

    let pending = null;
    let observer = null;
    let expiry = null;

    function clearPending() {
        pending = null;
        observer?.disconnect();
        observer = null;
        if (expiry !== null) window.clearTimeout(expiry);
        expiry = null;
    }

    function savedLabel(button) {
        return button.getAttribute('aria-label') ?? button.getAttribute('title') ?? '';
    }

    function isSaved(button) {
        return (
            button.classList.contains('bookmarked') &&
            (button.getAttribute('aria-pressed') === 'true' ||
                (savedLabel(button) !== '' && savedLabel(button) !== pending?.label))
        );
    }

    function confirmPending() {
        const candidate = pending;
        if (!candidate) return;

        if (
            location.href !== candidate.url ||
            !candidate.post.isConnected ||
            candidate.post.id !== candidate.postId ||
            !candidate.post.contains(candidate.button) ||
            !candidate.button.matches('.bookmark') ||
            !isSaved(candidate.button)
        ) {
            if (
                location.href !== candidate.url ||
                !candidate.post.isConnected ||
                candidate.post.id !== candidate.postId ||
                !candidate.post.contains(candidate.button)
            ) {
                clearPending();
            }
            return;
        }

        const message = {
            type: CONFIRMED_MESSAGE,
            url: candidate.url,
            postNumber: candidate.postNumber,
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

    function clickedBookmark(event) {
        if (!event.isTrusted || !(event.target instanceof Element)) return;
        const button = event.target.closest('.bookmark');
        const menuTrigger = button?.closest('.bookmark-menu-trigger');
        if (!button || (menuTrigger && menuTrigger !== button)) return;

        if (pending?.button === button) {
            clearPending();
            return;
        }
        clearPending();

        const post = button.closest('[id^="post_"]');
        const match = /^post_(\d+)$/u.exec(post?.id ?? '');
        const postNumber = Number(match?.[1]);
        if (!post || !match || !Number.isSafeInteger(postNumber) || postNumber < 1) return;
        if (
            button.classList.contains('bookmarked') ||
            button.getAttribute('aria-pressed') === 'true'
        ) {
            return;
        }

        pending = {
            button,
            label: savedLabel(button),
            post,
            postId: post.id,
            postNumber: String(postNumber),
            url: location.href,
        };

        observer = new MutationObserver(confirmPending);
        observer.observe(post, {
            attributes: true,
            attributeFilter: ['aria-label', 'aria-pressed', 'class', 'title'],
            childList: true,
            subtree: true,
        });
        observer.observe(document.documentElement, { childList: true, subtree: true });
        expiry = window.setTimeout(clearPending, 20_000);
    }

    document.addEventListener('click', clickedBookmark, { capture: true, passive: true });
    window.addEventListener('pagehide', clearPending);
    window.addEventListener('hashchange', clearPending);
    window.addEventListener('popstate', clearPending);
    chrome.runtime.onMessage.addListener((message) => {
        if (message?.type === RESET_MESSAGE && message.site === 'linux.do') clearPending();
    });
    window[SLOT] = { clear: clearPending };
})();
