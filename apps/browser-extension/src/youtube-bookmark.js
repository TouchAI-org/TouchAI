// Copyright (c) 2026. 千诚. Licensed under GPL v3

(function installTouchAIYouTubeBookmarkWatcher() {
    const SLOT = '__touchaiYouTubeBookmarkWatcher';
    const CONFIRMED_MESSAGE = 'touchai-site-bookmark-confirmed';
    const RESET_MESSAGE = 'touchai-site-bookmark-reset';
    const CONFIRMATION_KEY = 'touchai:youtube:watch-later-confirmed';
    const VIDEO_ID = /^[\w-]{6,32}$/u;
    const SAVE_LABEL = /save to playlist|save video to playlist|保存到播放列表|添加到播放列表/iu;
    const WATCH_LATER_LABEL = /watch later|稍后观看|稍後觀看/iu;
    const ADD_WATCH_LATER_LABEL =
        /save to watch later|add to watch later|保存到稍后观看|添加到稍后观看/iu;
    const REMOVE_WATCH_LATER_LABEL =
        /remove from watch later|remove watch later|saved to watch later|已从稍后观看移除|已保存到稍后观看/iu;
    const SELECTED_LABEL = /\bselected\b|已选中|已選中|已选择|已選擇/iu;
    const NOT_SELECTED_LABEL = /\bnot selected\b|未选中|未選中|未选择|未選擇/iu;
    const EXPIRY_MS = 20_000;
    const VERIFY_DELAY_MS = 120;
    const VERIFY_SETTLE_MS = 160;
    const CONTROL_SELECTOR =
        'button, [role="button"], [role="menuitem"], [role="menuitemcheckbox"], [role="option"], tp-yt-paper-item';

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
        const label = controlLabel(control);
        if (ADD_WATCH_LATER_LABEL.test(label) || NOT_SELECTED_LABEL.test(label)) return false;
        if (REMOVE_WATCH_LATER_LABEL.test(label) || SELECTED_LABEL.test(label)) return true;
        for (const attribute of ['aria-checked', 'aria-pressed', 'aria-selected']) {
            const value = control.getAttribute(attribute);
            if (value === 'true') return true;
            if (value === 'false') return false;
        }
        return null;
    }

    function isSaveControl(control) {
        const label = controlLabel(control);
        return (
            SAVE_LABEL.test(label) ||
            (/\bsave\b/iu.test(label) && !WATCH_LATER_LABEL.test(label)) ||
            /^(?:保存|添加)$/u.test(label)
        );
    }

    function clearPending() {
        awaitingSelection = null;
        pending = null;
        observer?.disconnect();
        observer = null;
        if (expiry !== null) window.clearTimeout(expiry);
        expiry = null;
    }

    function writeConfirmation(candidate) {
        try {
            window.sessionStorage?.setItem(
                CONFIRMATION_KEY,
                JSON.stringify({
                    videoId: candidate.videoId,
                    url: candidate.url,
                    candidateId: candidate.candidateId,
                    confirmedAt: Date.now(),
                })
            );
        } catch {
            // The in-memory message still proves the same trusted interaction.
        }
    }

    function watchLaterControl() {
        return (
            [...document.querySelectorAll(CONTROL_SELECTOR)]
                .filter((control) => WATCH_LATER_LABEL.test(controlLabel(control)))
                .find((control) => selectionState(control) === true) ?? null
        );
    }

    function saveControl() {
        return (
            [...document.querySelectorAll(CONTROL_SELECTOR)].find((control) =>
                isSaveControl(control)
            ) ?? null
        );
    }

    function controlFromEvent(event) {
        const path =
            typeof event?.composedPath === 'function' ? event.composedPath() : [event?.target];
        for (const target of path) {
            if (typeof target?.matches === 'function' && target.matches(CONTROL_SELECTOR)) {
                return target;
            }
            const control =
                typeof target?.closest === 'function' ? target.closest(CONTROL_SELECTOR) : null;
            if (control) return control;
        }
        return null;
    }

    function scheduleMenuVerification(candidate) {
        if (candidate.verificationScheduled) return;
        candidate.verificationScheduled = true;
        window.setTimeout(() => {
            candidate.verificationScheduled = false;
            if (pending !== candidate) return;

            if (watchLaterControl()) {
                confirmPending();
                return;
            }

            const save = saveControl();
            if (!save || typeof save.click !== 'function') {
                scheduleMenuVerification(candidate);
                return;
            }
            save.click();
            window.setTimeout(() => {
                if (pending !== candidate) return;
                confirmPending();
                if (pending !== candidate) {
                    if (typeof save.click === 'function') save.click();
                    return;
                }
                scheduleMenuVerification(candidate);
            }, VERIFY_SETTLE_MS);
        }, VERIFY_DELAY_MS);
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
        const liveControl = watchLaterControl();
        const control =
            liveControl ?? (selectionState(candidate.control) === true ? candidate.control : null);
        if (!control) {
            scheduleMenuVerification(candidate);
            return;
        }

        writeConfirmation(candidate);

        clearPending();
        try {
            const result = globalThis.chrome.runtime.sendMessage({
                type: CONFIRMED_MESSAGE,
                site: 'youtube.com',
                objectId: candidate.videoId,
                url: candidate.url,
                candidateId: candidate.candidateId,
            });
            if (result && typeof result.catch === 'function') void result.catch(() => {});
        } catch {
            // A missing extension receiver cannot turn this site action into a second attempt.
        }
    }

    function clickedControl(event) {
        if (!event.isTrusted) return;
        const control = controlFromEvent(event);
        if (!control) return;

        const current = currentVideo();
        const label = controlLabel(control);
        if (isSaveControl(control) && current) {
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

        pending = {
            ...awaitingSelection,
            control,
            candidateId: crypto.randomUUID(),
            verificationScheduled: false,
        };
        awaitingSelection = null;
        observer = new MutationObserver(confirmPending);
        observer.observe(document.documentElement, {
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
        observer.observe(pending.control, {
            attributes: true,
            attributeFilter: [
                'aria-checked',
                'aria-pressed',
                'aria-selected',
                'aria-label',
                'title',
            ],
        });
        scheduleMenuVerification(pending);
    }

    for (const type of ['pointerup', 'click']) {
        document.addEventListener(type, clickedControl, { capture: true, passive: true });
    }
    for (const type of ['pagehide', 'hashchange', 'popstate', 'yt-navigate-finish']) {
        window.addEventListener(type, clearPending);
    }
    globalThis.chrome.runtime.onMessage.addListener((message) => {
        if (message?.type === RESET_MESSAGE && message.site === 'youtube.com') clearPending();
    });
    window[SLOT] = { clear: clearPending };
})();
