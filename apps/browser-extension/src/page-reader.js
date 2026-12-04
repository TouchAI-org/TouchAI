// Copyright (c) 2026. 千诚. Licensed under GPL v3

/**
 * Injected into the page by chrome.scripting.executeScript. It must stay self-contained:
 * no imports, no closures, no Chrome APIs. It reads only what the user can already see.
 */
export function readLinuxDoPage() {
    const match = location.pathname.match(
        /^\/t\/(?:(\d+)(?:\/(\d+))?|[^/]+\/(\d+)(?:\/(\d+))?)\/?$/u
    );
    const postNumber = Number(match?.[2] ?? match?.[4] ?? 0);
    const selection = window.getSelection();
    const selectionText =
        selection && !selection.isCollapsed ? selection.toString().trim().slice(0, 20_000) : '';
    const anchor =
        selection?.anchorNode instanceof Element
            ? selection.anchorNode
            : selection?.anchorNode?.parentElement;
    const selectedPost = selectionText ? (anchor?.closest('[id^="post_"]') ?? null) : null;
    const selectedPostNumber = Number(selectedPost?.id?.replace(/^post_/u, '') ?? 0) || null;
    const focusedNumber = selectedPostNumber || postNumber;
    const post = document.querySelector(`#post_${focusedNumber || 1}`);
    const body = (post?.querySelector('.cooked')?.innerText ?? '').trim();
    const title = (
        document.querySelector('#topic-title h1')?.textContent ??
        document.title.replace(/\s*-\s*LINUX DO\s*$/u, '')
    ).trim();
    const author = post?.querySelector('.username')?.textContent?.trim() ?? null;
    return {
        url: location.href,
        title,
        body,
        author,
        focusedPostNumber: focusedNumber || null,
        selectionText,
        selectedPostNumber,
    };
}
