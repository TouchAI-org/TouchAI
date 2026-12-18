// Copyright (c) 2026. 千诚. Licensed under GPL v3

/**
 * Injected into the page by chrome.scripting.executeScript. It must stay self-contained:
 * no imports, no closures, no Chrome APIs. It reads only what the user can already see.
 * The save entry decides whether a page selection may be read at all.
 */
export function readLinuxDoPage(intent, token, favoritePostNumber) {
    const match = location.pathname.match(
        /^\/t\/(?:(\d+)(?:\/(\d+))?|[^/]+\/(\d+)(?:\/(\d+))?)\/?$/u
    );
    const postNumber = Number(match?.[2] ?? match?.[4] ?? 0);
    const fields = 'input, textarea, [contenteditable="true"], nav, header, [role="navigation"]';
    function element(node) {
        return node instanceof Element ? node : (node?.parentElement ?? null);
    }
    function floorOf(node) {
        return element(node)?.closest('[id^="post_"]') ?? null;
    }
    function authorOf(post) {
        return (
            post
                ?.querySelector('.topic-meta-data .names .first a[data-user-card]')
                ?.textContent?.trim() ||
            post?.querySelector('.username')?.textContent?.trim() ||
            null
        );
    }
    // The reply entry owns its target, so a range left on screen never feeds it.
    const selection =
        intent === 'parent' || intent === 'reply' || intent === 'favorite'
            ? null
            : window.getSelection();
    const copied =
        selection && !selection.isCollapsed
            ? String(selection.toString()).replace(/\r\n?/gu, '\n').trim()
            : '';
    const marked = copied.slice(0, 20_000);
    const anchor = element(selection?.anchorNode);
    const focusNode = selection?.focusNode ?? selection?.anchorNode;
    const focus = element(focusNode);
    const floor = floorOf(selection?.anchorNode);
    // A passage that leaves its floor, or sits in the editor or the page frame, saves nothing.
    const oneFloor =
        Boolean(marked) &&
        floor !== null &&
        floor === floorOf(focusNode) &&
        !anchor?.closest(fields) &&
        !focus?.closest(fields);
    const selectedPostNumber = oneFloor ? Number(floor.id.replace(/^post_/u, '')) || null : null;
    const favoriteNumber =
        intent === 'favorite' && /^\d+$/u.test(String(favoritePostNumber ?? ''))
            ? String(favoritePostNumber)
            : null;
    const anchored =
        intent === 'favorite' ? Number(favoriteNumber ?? 0) : selectedPostNumber || postNumber;
    const post = document.querySelector(`#post_${anchored || 1}`);
    // A whole-reply read touches the page text the user pointed at, and nothing else.
    const body = intent === 'reply' ? '' : (post?.querySelector('.cooked')?.innerText ?? '').trim();
    const title = (
        document.querySelector('#topic-title h1')?.textContent ??
        document.title.replace(/\s*-\s*LINUX DO\s*$/u, '')
    ).trim();
    const author = intent === 'reply' ? null : authorOf(post);
    // Only the isolated world's own hand-off may name the reply, and it answers once.
    const held =
        intent === 'reply' ? (window.__touchaiReply?.take?.(token, 'linuxdo') ?? null) : null;
    const replyRoot = held?.ok ? held.root : null;
    const reply = replyRoot
        ? {
              id: /^post_(\d+)$/u.exec(replyRoot.id ?? '')?.[1] ?? null,
              body: replyRoot.querySelector('.cooked')?.innerText ?? '',
              author: authorOf(replyRoot),
          }
        : null;
    const favoritePost =
        favoriteNumber && post?.id === `post_${favoriteNumber}`
            ? {
                  id: favoriteNumber,
                  body,
                  author: authorOf(post),
              }
            : null;
    return {
        url: location.href,
        title,
        body,
        author,
        focusedPostNumber: anchored || null,
        selectionText: oneFloor ? marked : '',
        selectionChars: oneFloor ? copied.length : 0,
        selectedPostNumber,
        selectionInvalid: intent !== 'parent' && Boolean(marked) && !oneFloor,
        reply,
        favoritePost,
        replyReason: intent === 'reply' ? (held?.reason ?? 'no-slot') : null,
    };
}
