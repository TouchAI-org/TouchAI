// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { KNOWLEDGE_SITES } from './config.js';

/** Specific origins keep the per-site status accurate for older, narrower grants. */
export const SITE_ORIGINS = Object.freeze({
    'linux.do': Object.freeze(['https://linux.do/*']),
    'nodeseek.com': Object.freeze(['https://www.nodeseek.com/*']),
    'v2ex.com': Object.freeze(['https://www.v2ex.com/*']),
    'x.com': Object.freeze(['https://x.com/*']),
    'youtube.com': Object.freeze(['https://www.youtube.com/*', 'https://youtu.be/*']),
});

/** One user gesture grants future HTTP and HTTPS platforms without another prompt. */
export const ALL_WEBSITE_ORIGINS = Object.freeze(['http://*/*', 'https://*/*']);

function coded(code) {
    return Object.assign(new Error(code), { code });
}

function originsOf(site) {
    return [...SITE_ORIGINS[site]];
}

/** Per-site state also recognizes narrow grants saved by earlier extension versions. */
export async function grantedSites(permissions) {
    const checks = await Promise.all(
        KNOWLEDGE_SITES.map(async (site) => [
            site,
            await permissions.contains({ origins: originsOf(site) }),
        ])
    );
    return checks.filter(([, granted]) => granted).map(([site]) => site);
}

/** The broad control reports only the broad grants it requested. */
export async function allWebsitesGranted(permissions) {
    return permissions.contains({ origins: [...ALL_WEBSITE_ORIGINS] });
}

/** The browser only honours this inside a click; the flag keeps accidental callers honest. */
export async function requestAllWebsites(permissions, options = {}) {
    if (options?.userGesture !== true) throw coded('requires-gesture');
    const granted = await permissions.request({ origins: [...ALL_WEBSITE_ORIGINS] });
    return granted ? 'granted' : 'denied';
}

/** Either event shape only means the answer the page holds is stale, so the caller re-reads. */
export function watchPermissionChanges(permissions, onRecheck) {
    const added = permissions.onAdded;
    const removed = permissions.onRemoved;
    if (added?.addListener && removed?.addListener) {
        added.addListener(onRecheck);
        removed.addListener(onRecheck);
        return () => {
            added.removeListener(onRecheck);
            removed.removeListener(onRecheck);
        };
    }
    permissions.onChanged?.addListener(onRecheck);
    return () => permissions.onChanged?.removeListener(onRecheck);
}
