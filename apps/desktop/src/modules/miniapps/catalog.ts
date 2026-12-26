// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import type { MiniappInstalledSnapshot, MiniappLaunchAction } from '@/modules/miniapps/launch';
import { MiniappContractError } from '@/types/miniapp/errors';
import { freezeJson } from '@/types/miniapp/json';

export interface MiniappSearchResult {
    readonly kind: 'miniapp';
    readonly group: 'miniapp';
    readonly id: string;
    readonly label: string;
    readonly primaryAction: MiniappLaunchAction;
    readonly accepts: readonly ('text' | 'file' | 'image')[];
}

interface IndexedResult {
    readonly result: MiniappSearchResult;
    readonly label: string;
    readonly terms: readonly string[];
}

function normalize(value: string) {
    return value.normalize('NFKC').trim().toLowerCase();
}

function indexSnapshots(snapshots: readonly MiniappInstalledSnapshot[]): readonly IndexedResult[] {
    if (snapshots.length > 256) throw new MiniappContractError('INVALID_SNAPSHOT');
    const seen = new Set<string>();
    const items: IndexedResult[] = [];
    for (const snapshot of snapshots) {
        if (
            !/^[a-zA-Z0-9_-]{1,96}$/u.test(snapshot.appId) ||
            !/^sha256:[a-f0-9]{64}$/u.test(snapshot.revisionId) ||
            typeof snapshot.enabled !== 'boolean' ||
            (snapshot.displayName !== undefined &&
                (typeof snapshot.displayName !== 'string' ||
                    !snapshot.displayName.length ||
                    Array.from(snapshot.displayName).length > 160 ||
                    snapshot.displayName.trim() !== snapshot.displayName)) ||
            seen.has(snapshot.appId)
        ) {
            throw new MiniappContractError('INVALID_SNAPSHOT');
        }
        seen.add(snapshot.appId);
        if (!snapshot.enabled) continue;
        if (
            snapshot.manifest.contributes.entries.length > 32 ||
            snapshot.manifest.contributes.search.length > 64
        )
            throw new MiniappContractError('INVALID_SNAPSHOT');
        for (const contribution of snapshot.manifest.contributes.search) {
            const entry = snapshot.manifest.contributes.entries.find(
                (item) => item.id === contribution.entryId
            );
            if (!entry?.modes[contribution.mode])
                throw new MiniappContractError('INVALID_SNAPSHOT');
            items.push(
                freezeJson({
                    result: {
                        kind: 'miniapp',
                        group: 'miniapp',
                        id: `${snapshot.appId}/${contribution.id}`,
                        label: entry.title,
                        primaryAction: {
                            kind: 'miniapp.launch',
                            appId: snapshot.appId,
                            revisionId: snapshot.revisionId,
                            contributionId: contribution.id,
                            entryId: entry.id,
                            mode: contribution.mode,
                        },
                        accepts: [...contribution.accepts],
                    },
                    label: normalize(entry.title),
                    terms: [
                        normalize(snapshot.displayName ?? snapshot.manifest.name),
                        normalize(snapshot.manifest.name),
                        ...contribution.keywords.map(normalize),
                    ],
                })
            );
        }
    }
    return items;
}

/** Rebuildable metadata projection: no authority over installation, grants or instances. */
export function createMiniappCatalog(snapshots: readonly MiniappInstalledSnapshot[] = []) {
    let items = indexSnapshots(snapshots);
    const page = (
        query: string,
        limit = 60,
        offset = 0,
        inputKinds: MiniappSearchResult['accepts'] = []
    ) => {
        if (
            typeof query !== 'string' ||
            query.length > 512 ||
            !Number.isInteger(limit) ||
            limit < 1 ||
            limit > 200 ||
            !Number.isSafeInteger(offset) ||
            offset < 0 ||
            inputKinds.length > 3 ||
            inputKinds.some((kind) => !['text', 'file', 'image'].includes(kind))
        )
            throw new MiniappContractError('INVALID_PARAMS');
        const term = normalize(query);
        const matches = items
            .map((item) => ({
                item,
                score:
                    item.label === term
                        ? 0
                        : item.label.startsWith(term)
                          ? 1
                          : item.label.includes(term)
                            ? 2
                            : item.terms.some((candidate) => candidate.includes(term))
                              ? 3
                              : -1,
            }))
            .filter(
                ({ score, item }) =>
                    score >= 0 && inputKinds.every((kind) => item.result.accepts.includes(kind))
            )
            .sort((left, right) => {
                if (left.score !== right.score) return left.score - right.score;
                if (left.item.label !== right.item.label)
                    return left.item.label < right.item.label ? -1 : 1;
                return left.item.result.id < right.item.result.id
                    ? -1
                    : left.item.result.id === right.item.result.id
                      ? 0
                      : 1;
            });
        if (offset > matches.length) throw new MiniappContractError('STALE_RESULT');
        return freezeJson({
            items: matches.slice(offset, offset + limit).map(({ item }) => item.result),
            total: matches.length,
        });
    };
    return {
        replace(next: readonly MiniappInstalledSnapshot[]) {
            items = indexSnapshots(next);
        },
        search(query: string, limit = 60): readonly MiniappSearchResult[] {
            return page(query, limit).items;
        },
        page,
    };
}
