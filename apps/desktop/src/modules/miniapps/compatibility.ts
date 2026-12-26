// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import { satisfies, valid } from 'semver';

import capabilities from '@/modules/miniapps/host.v1.json';
import type { MiniappManifest } from '@/modules/miniapps/manifest';
import { freezeJson } from '@/types/miniapp/json';

export const MINIAPP_HOST = freezeJson(capabilities);

export interface MiniappHostCapabilities {
    readonly apiVersion: string;
    readonly services: Readonly<Record<string, string>>;
}

export function checkMiniappCompatibility(
    manifest: MiniappManifest,
    host: MiniappHostCapabilities
) {
    const supports = (name: string, range: string) => {
        const version = Object.prototype.hasOwnProperty.call(host.services, name)
            ? host.services[name]
            : undefined;
        return typeof version === 'string' && valid(version) !== null && satisfies(version, range);
    };
    const missingRequired = Object.entries(manifest.requires)
        .filter(([name, range]) => !supports(name, range))
        .map(([name]) => name);
    const missingOptional = Object.entries(manifest.optional)
        .filter(([name, range]) => !supports(name, range))
        .map(([name]) => name);
    if (!valid(host.apiVersion) || !satisfies(host.apiVersion, manifest.hostApi))
        missingRequired.unshift('hostApi');
    return { compatible: missingRequired.length === 0, missingRequired, missingOptional };
}
