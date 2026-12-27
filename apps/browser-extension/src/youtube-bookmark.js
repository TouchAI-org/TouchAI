// Copyright (c) 2026. 千诚. Licensed under GPL v3

(function installTouchAIYouTubeBookmarkWatcher() {
    const SLOT = '__touchaiYouTubeBookmarkWatcher';
    const CONFIRMED_MESSAGE = 'touchai-site-bookmark-confirmed';
    const RESET_MESSAGE = 'touchai-site-bookmark-reset';
    const VIDEO_ID = /^[\w-]{6,32}$/u;
    const SAVE_LABEL = /save to playlist|save video to playlist|保存到播放列表|添加到播放列表/iu;
    const WATCH_LATER_LABEL = /watch later|稍后观看|稍後觀看/iu;
    const SELECTED_LABEL = /\bselected\b|已选中|已選中|已选择|已選擇/iu;
    const NOT_SELECTED_LABEL = /\bnot selected\b|未选中|未選中|未选择|未選擇/iu;
    const EXPIRY_MS = 20_000;

    if (window[SLOT] || location.origin !== 'https://www.youtube.com') return;

    let awaitingSelection = null;
    let pending = null;
    let observer = null;
    let expiry = null;

    function currentVideo() {
        let address;
        try {
            address = new URL(location.href);
        } catch {
            return null;
        }
        const videoId = address.searchParams.get('v');
        if (address.pathname !== '/watch' || !VIDEO_ID.test(videoId ?? '')) return null;
        return { videoId, origin: address.origin, pathname: address.pathname };
    }

    function controlLabel(control) {
        return [
            control?.getAttribute('aria-label'),
            control?.getAttribute('title'),
            control?.getAttribute('data-tooltip-text'),
            control?.textContent,
        ]
            .filter(Boolean)
            .join(' ')
            .replace(/\s+/gu, ' ')
            .trim();
    }

    function selectionState(control) {
        for (const attribute of ['aria-checked', 'aria-pressed', 'aria-selected']) {
            const value = control.getAttribute(attribute);
            if (value === 'true') return true;
            if (value === 'false') return false;
        }
        const label = controlLabel(control);
        if (NOT_SELECTED_LABEL.test(label)) return false;
        if (SELECTED_LABEL.test(label)) return true;
        return null;
    }

    function clearPending() {
        awaitingSelection = null;
        pending = null;
        observer?.disconnect();
        observer = null;
        if (expiry !== null) window.clearTimeout(expiry);
        expiry = null;
    }

    function confirmPending() {
        const candidate = pending;
        const current = currentVideo();
        if (!candidate || !current) {
            clearPending();
            return;
        }
        if (
            current.videoId !== candidate.videoId ||
            current.origin !== candidate.origin ||
            current.pathname !== candidate.pathname
        ) {
            clearPending();
            return;
        }
        if (!candidate.control.isConnected || selectionState(candidate.control) !== true) return;

        clearPending();
        try {
            const result = globalThis.chrome.runtime.sendMessage({
                type: CONFIRMED_MESSAGE,
                site: 'youtube.com',
                objectId: candidate.videoId,
                url: candidate.url,
                candidateId: crypto.randomUUID(),
            });
            if (result && typeof result.catch === 'function') void result.catch(() => {});
        } catch {
            // A missing extension receiver cannot turn this site action into a second attempt.
        }
    }

    function clickedControl(event) {
        if (!event.isTrusted || !(event.target instanceof Element)) return;
        const control = event.target.closest(
            'button, [role="button"], [role="menuitem"], [role="menuitemcheckbox"]'
        );
        if (!control) return;

        const current = currentVideo();
        const label = controlLabel(control);
        if (SAVE_LABEL.test(label) && current) {
            clearPending();
            awaitingSelection = { ...current, url: location.href };
            expiry = window.setTimeout(clearPending, EXPIRY_MS);
            return;
        }

        if (!awaitingSelection) return;
        if (!WATCH_LATER_LABEL.test(label)) {
            if (/menuitem|checkbox/iu.test(control.getAttribute('role') ?? '')) clearPending();
            return;
        }

        const before = selectionState(control);
        if (before !== false || !current) {
            clearPending();
            return;
        }
        if (
            current.videoId !== awaitingSelection.videoId ||
            current.origin !== awaitingSelection.origin ||
            current.pathname !== awaitingSelection.pathname
        ) {
            clearPending();
            return;
        }

        pending = { ...awaitingSelection, control };
        awaitingSelection = null;
        observer = new MutationObserver(confirmPending);
        observer.observe(control, {
            attributes: true,
            attributeFilter: [
                'aria-checked',
                'aria-pressed',
                'aria-selected',
                'aria-label',
                'title',
            ],
            childList: true,
            characterData: true,
            subtree: true,
        });
    }

    document.addEventListener('click', clickedControl, { capture: true, passive: true });
    for (const type of ['pagehide', 'hashchange', 'popstate', 'yt-navigate-finish']) {
        window.addEventListener(type, clearPending);
    }
    globalThis.chrome.runtime.onMessage.addListener((message) => {
        if (message?.type === RESET_MESSAGE && message.site === 'youtube.com') clearPending();
    });
    window[SLOT] = { clear: clearPending };
})();
