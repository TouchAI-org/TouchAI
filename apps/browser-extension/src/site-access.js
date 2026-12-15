// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { KNOWLEDGE_SITES } from './config.js';

/** Exactly the origins the manifest already offers, grouped so one site means one consent. */
export const SITE_ORIGINS = Object.freeze({
    'linux.do': Object.freeze(['https://linux.do/*']),
    'nodeseek.com': Object.freeze(['https://www.nodeseek.com/*']),
    'v2ex.com': Object.freeze(['https://www.v2ex.com/*']),
    'x.com': Object.freeze(['https://x.com/*']),
    'youtube.com': Object.freeze(['https://www.youtube.com/*', 'https://youtu.be/*'])
});

function coded(code) {
    return Object.assign(new Error(code), { code });
}

function originsOf(site) {
    return [...SITE_ORIGINS[site]];
}

/** A site counts as authorised only when the browser granted every origin it is made of. */
export async function grantedSites(permissions) {
    const checks = await Promise.all(
        KNOWLEDGE_SITES.map(async (site) => [
            site,
            await permissions.contains({ origins: originsOf(site) })
        ])
    );
    return checks.filter(([, granted]) => granted).map(([site]) => site);
}

/** The browser only honours this inside a click; the flag keeps accidental callers honest. */
export async function requestSite(permissions, site, options = {}) {
    if (!KNOWLEDGE_SITES.includes(site)) throw coded('unknown-site');
    if (options?.userGesture !== true) throw coded('requires-gesture');
    const granted = await permissions.request({ origins: originsOf(site) });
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
