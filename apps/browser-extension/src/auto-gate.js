// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { KNOWLEDGE_SITES } from './config.js';

// A site stays closed until its authenticated, user-triggered flow is validated end to end.
export const VERIFIED_AUTO_SITES = Object.freeze([
    'linux.do',
    'x.com',
    'v2ex.com',
    'youtube.com',
]);

/** Why automatic linkage would refuse a site; the settings page reads it and nothing sends. */
export function autoCaptureBlock({
    config,
    site,
    granted,
    paired,
    verified = VERIFIED_AUTO_SITES.includes(site),
}) {
    if (!KNOWLEDGE_SITES.includes(site)) return 'unknown-site';
    if (config?.enabled !== true) return 'disabled';
    if (config?.excludedSites?.includes(site)) return 'excluded';
    if (granted !== true) return 'not-granted';
    if (paired !== true) return 'not-paired';
    if (verified !== true) return 'unverified';
    return null;
}
