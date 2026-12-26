// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import {
    type MiniappThemeSnapshot,
    readMiniappThemeSnapshot,
    validateMiniappThemeSnapshot,
} from '@/components/miniapps/theme';
import { freezeJson } from '@/types/miniapp/json';
import {
    createVisualReplyThemeSnapshot,
    normalizeVisualReplyThemeSnapshot,
    VISUAL_REPLY_THEME_CHANGE_EVENT,
    type VisualReplyThemeSnapshot,
} from '@/utils/visualReply/theme';

export type MiniappRuntimeTheme = VisualReplyThemeSnapshot & {
    readonly $miniapp: MiniappThemeSnapshot;
};
const snapshots = new WeakMap<HTMLElement, { signature: string; revision: number }>();

export function normalizeMiniappRuntimeTheme(
    value: unknown
): VisualReplyThemeSnapshot | MiniappRuntimeTheme {
    const shared = normalizeVisualReplyThemeSnapshot(value);
    if (!value || typeof value !== 'object' || !Object.hasOwnProperty.call(value, '$miniapp'))
        return shared;
    return {
        ...shared,
        $miniapp: validateMiniappThemeSnapshot((value as { $miniapp: unknown }).$miniapp),
    };
}

/** One bounded public snapshot per root; unchanged preferences retain their revision. */
function read(root: HTMLElement = document.documentElement): MiniappRuntimeTheme {
    const view = root.ownerDocument.defaultView!;
    const mode =
        root.dataset.theme === 'dark' ||
        root.classList.contains('dark') ||
        view.getComputedStyle(root).colorScheme === 'dark'
            ? 'dark'
            : 'light';
    const metadata = readMiniappThemeSnapshot(root, {
        revision: 'theme-0',
        mode,
        locale: root.lang || root.ownerDocument.documentElement.lang || 'en-US',
        reducedMotion:
            root.hasAttribute('data-reduced-motion') ||
            (view.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false),
    });
    const shared = createVisualReplyThemeSnapshot(root);
    const signature = JSON.stringify({ ...shared, $miniapp: metadata });
    const previous = snapshots.get(root);
    const revision =
        previous?.signature === signature ? previous.revision : (previous?.revision ?? 0) + 1;
    snapshots.set(root, { signature, revision });
    return freezeJson({ ...shared, $miniapp: { ...metadata, revision: `theme-${revision}` } });
}

function subscribe(changed: () => void, root: HTMLElement = document.documentElement): () => void {
    const view = root.ownerDocument.defaultView!;
    const observer = new view.MutationObserver(changed);
    observer.observe(root, {
        attributes: true,
        attributeFilter: ['class', 'style', 'lang', 'data-theme', 'data-reduced-motion'],
    });
    const media = ['(prefers-reduced-motion: reduce)', '(prefers-color-scheme: dark)'].flatMap(
        (query) => (view.matchMedia ? [view.matchMedia(query)] : [])
    );
    for (const item of media) item.addEventListener('change', changed);
    view.addEventListener(VISUAL_REPLY_THEME_CHANGE_EVENT, changed);
    return () => {
        observer.disconnect();
        for (const item of media) item.removeEventListener('change', changed);
        view.removeEventListener(VISUAL_REPLY_THEME_CHANGE_EVENT, changed);
    };
}

export const miniappThemeSource = { read, subscribe } as const;
