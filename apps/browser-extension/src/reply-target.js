// Copyright (c) 2026. 千诚. Licensed under GPL v3

/**
 * Installed as an isolated-world content script, so it must stay a classic script: no imports,
 * no exports, and it copies no reply text. It remembers only the element under the pointer and
 * the server identity that element holds, and hands both out once to the extension's own reader.
 */
(function installTouchAIReplyTarget() {
    const SLOT = '__touchaiReply';
    const TARGET_MESSAGE = 'touchai-reply-target';
    const RESET_MESSAGE = 'touchai-reply-reset';
    const BLOCKED = [
        'input',
        'textarea',
        '[contenteditable="true"]',
        'nav',
        'header',
        '[role="navigation"]',
        'select',
        'button',
        'a[href]',
        'img',
        'svg',
        'video',
        'audio',
        'iframe',
    ].join(', ');

    const HOSTS = {
        'linux.do': {
            key: 'linuxdo',
            page: /^\/t\/(?:\d+|[^/]+\/\d+)/u,
            root: '[id^="post_"]',
            identity: fromPost,
        },
        'www.nodeseek.com': {
            key: 'nodeseek',
            page: /^\/post-\d+-\d+/u,
            root: '.content-item[data-comment-id], .discussion-item, .floor-item, [id^="floor"]',
            identity: fromFloor,
        },
        'www.v2ex.com': {
            key: 'v2ex',
            page: /^\/t\/\d+/u,
            root: '[data-reply-id], .cell[id^="r_"]',
            identity: fromReply,
        },
        'x.com': {
            key: 'x',
            page: /^\/[^/]+\/status\/\d+/u,
            root: '[data-testid="tweet"]',
            identity: fromCard,
        },
    };

    function digits(value) {
        const text = String(value ?? '');
        return /^\d+$/u.test(text) ? text : null;
    }

    function fromPost(root) {
        const id = digits(/^post_(\d+)$/u.exec(root.id ?? '')?.[1]);
        return id ? { id, key: `post:${id}` } : null;
    }

    function fromReply(root) {
        const id = digits(
            root.getAttribute('data-reply-id') ?? /^r_(\d+)$/u.exec(root.id ?? '')?.[1]
        );
        return id ? { id, key: `reply:${id}` } : null;
    }

    // Only the site's own floor link names a floor; an in-page anchor proves nothing.
    function fromFloor(root) {
        const topic = /^\/post-(\d+)-(\d+)/u.exec(location.pathname);
        const link = root.querySelector(
            '.floor-link-wrapper a.floor-link, a.floor-link-wrapper'
        )?.href;
        if (!topic || !link) return null;
        let parsed = null;
        try {
            parsed = new URL(link, location.href);
        } catch {
            return null;
        }
        if (parsed.origin !== location.origin) return null;
        // A link to another page of the topic does not describe the floor on screen.
        if (parsed.pathname !== location.pathname) return null;
        const own = /^\/post-(\d+)-(\d+)/u.exec(parsed.pathname);
        if (!own || own[1] !== topic[1]) return null;
        const fragment = parsed.hash.replace(/^#/u, '');
        if (!fragment || fragment === '0') return null;
        if (root.matches('.content-item[data-comment-id]') && root.id !== fragment) return null;
        return {
            id: fragment,
            key: `floor:${topic[1]}/${fragment}`,
            topic: topic[1],
            fragment,
            permalink: `${parsed.origin}${parsed.pathname}#${fragment}`,
        };
    }

    // A card quoting another post holds two byline links, so its own id is not knowable.
    function fromCard(root) {
        const ids = new Set();
        const handles = new Set();
        for (const link of root.querySelectorAll('a[href*="/status/"]')) {
            if (!link.querySelector('time')) continue;
            const parsed = /^https:\/\/x\.com\/([^/]+)\/status\/(\d+)/u.exec(link.href ?? '');
            if (!parsed) continue;
            ids.add(parsed[2]);
            handles.add(parsed[1]);
        }
        if (ids.size !== 1) return null;
        return { id: [...ids][0], key: `tweet:${[...ids][0]}`, handle: [...handles][0] };
    }

    const site = HOSTS[location.hostname] ?? null;
    if (!site || window.top !== window) return;
    if (window[SLOT]?.site === site.key) return;

    let pending = null;
    let seen = 0;

    function sameKey(target) {
        const current = site.identity(target.root);
        return current !== null && current.key === target.identity.key;
    }

    function onContextMenu(event) {
        // Any right-click ends the previous target, even one this click then refuses.
        pending = null;
        if (!event.isTrusted) return;
        const selection = window.getSelection ? window.getSelection() : null;
        // A range the user left on screen belongs to the selection entry, never to this one.
        if (selection && !selection.isCollapsed) return;
        const target = event.target;
        if (!target || typeof target.closest !== 'function') return;
        if (target.closest(BLOCKED)) return;
        if (!site.page.test(location.pathname)) return;
        const root = target.closest(site.root);
        if (!root) return;
        const identity = site.identity(root);
        if (!identity) return;
        seen += 1;
        pending = {
            token: `reply-${seen}`,
            root,
            site: site.key,
            identity,
            url: location.href,
        };
        const api = window.chrome;
        if (!api?.runtime?.sendMessage) return;
        try {
            api.runtime.sendMessage({
                type: TARGET_MESSAGE,
                token: pending.token,
                site: pending.site,
                id: pending.identity.id,
                url: pending.url,
            });
        } catch {
            // A worker that is not awake yet is asked again by the next right-click.
        }
    }

    function take(token, asked) {
        const target = pending;
        pending = null;
        if (!target || target.token !== token || target.site !== asked) {
            return { ok: false, reason: 'no-target' };
        }
        if (target.root.ownerDocument !== document) return { ok: false, reason: 'other-document' };
        if (!target.root.isConnected) return { ok: false, reason: 'detached' };
        if (location.href !== target.url) return { ok: false, reason: 'navigated' };
        if (target.root.closest(site.root) !== target.root) return { ok: false, reason: 'moved' };
        if (!sameKey(target)) return { ok: false, reason: 'identity-changed' };
        return { ok: true, root: target.root, identity: target.identity };
    }

    function onMessage(message) {
        // Only this site's teardown may take this page's entry away.
        if (message?.type !== RESET_MESSAGE || message?.site !== site.key) return;
        document.removeEventListener('contextmenu', onContextMenu, true);
        window.removeEventListener('pagehide', clearTarget);
        window.removeEventListener('hashchange', clearTarget);
        window.removeEventListener('popstate', clearTarget);
        window.chrome?.runtime?.onMessage?.removeListener?.(onMessage);
        clearTarget();
        delete window[SLOT];
    }

    function clearTarget() {
        pending = null;
    }

    document.addEventListener('contextmenu', onContextMenu, true);
    window.addEventListener('pagehide', clearTarget);
    window.addEventListener('hashchange', clearTarget);
    window.addEventListener('popstate', clearTarget);
    window.chrome?.runtime?.onMessage?.addListener?.(onMessage);
    window[SLOT] = { site: site.key, take };
})();
