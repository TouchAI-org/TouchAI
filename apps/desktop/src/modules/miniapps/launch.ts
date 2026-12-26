// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import {
    checkMiniappCompatibility,
    type MiniappHostCapabilities,
} from '@/modules/miniapps/compatibility';
import { MINIAPP_MODES, type MiniappManifest, type MiniappMode } from '@/modules/miniapps/manifest';
import { createMiniappParameterResolver } from '@/modules/miniapps/parameters';
import { MiniappContractError } from '@/types/miniapp/errors';
import { copyJsonObject, freezeJson, type JsonObject } from '@/types/miniapp/json';

export interface MiniappInstalledSnapshot {
    readonly appId: string;
    readonly revisionId: string;
    readonly enabled: boolean;
    readonly manifest: MiniappManifest;
    readonly displayName?: string;
}

export interface MiniappEntryTarget {
    readonly appId: string;
    readonly revisionId: string;
    readonly entryId: string;
    readonly mode: MiniappMode;
}

export interface MiniappLaunchAction extends MiniappEntryTarget {
    readonly kind: 'miniapp.launch';
    readonly contributionId: string;
}

export interface MiniappLaunchOptions {
    readonly host: MiniappHostCapabilities;
    readonly arguments?: unknown;
    readonly fixedBindings?: unknown;
    readonly grantedPermissions: readonly string[];
    readonly conversationId?: number;
}

export type MiniappLaunchPlan<TTarget extends MiniappEntryTarget = MiniappLaunchAction> =
    | { readonly status: 'requires-conversation' }
    | { readonly status: 'requires-permissions'; readonly permissions: readonly string[] }
    | {
          readonly status: 'ready';
          readonly target: TTarget;
          readonly entry: string;
          readonly instancePolicy: 'reuse' | 'multiple' | 'per_invocation';
          readonly parameters: JsonObject;
          readonly fixedKeys: readonly string[];
          readonly conversationId?: number;
      };

/** Search activation must still refer to the contribution that produced the result. */
export function prepareMiniappLaunch(
    snapshot: MiniappInstalledSnapshot,
    target: MiniappLaunchAction,
    options: MiniappLaunchOptions
): MiniappLaunchPlan {
    requireAvailableRevision(snapshot, target);
    if (target.kind !== 'miniapp.launch') throw new MiniappContractError('STALE_RESULT');
    const contribution = snapshot.manifest.contributes.search.find(
        (item) => item.id === target.contributionId
    );
    if (
        !contribution ||
        contribution.entryId !== target.entryId ||
        contribution.mode !== target.mode
    )
        throw new MiniappContractError('STALE_RESULT');
    return prepareEntry(
        snapshot,
        {
            ...entryTarget(target),
            kind: 'miniapp.launch',
            contributionId: target.contributionId,
        },
        options
    );
}

/** Direct invocation does not require publishing the entry in search. */
export function prepareMiniappEntryLaunch(
    snapshot: MiniappInstalledSnapshot,
    target: MiniappEntryTarget,
    options: MiniappLaunchOptions
): MiniappLaunchPlan<MiniappEntryTarget> {
    return prepareEntry(snapshot, entryTarget(target), options);
}

function entryTarget(target: MiniappEntryTarget): MiniappEntryTarget {
    return {
        appId: target.appId,
        revisionId: target.revisionId,
        entryId: target.entryId,
        mode: target.mode,
    };
}

function requireAvailableRevision(snapshot: MiniappInstalledSnapshot, target: MiniappEntryTarget) {
    if (!snapshot.enabled || snapshot.appId !== target.appId)
        throw new MiniappContractError('APP_UNAVAILABLE');
    if (snapshot.revisionId !== target.revisionId) throw new MiniappContractError('STALE_RESULT');
}

/** A pure UI plan, never an authorization token. Native launch must repeat authority checks. */
function prepareEntry<TTarget extends MiniappEntryTarget>(
    snapshot: MiniappInstalledSnapshot,
    target: TTarget,
    options: MiniappLaunchOptions
): MiniappLaunchPlan<TTarget> {
    requireAvailableRevision(snapshot, target);
    if (!MINIAPP_MODES.includes(target.mode)) throw new MiniappContractError('MODE_UNSUPPORTED');
    const entry = snapshot.manifest.contributes.entries.find((item) => item.id === target.entryId);
    const surface = entry?.modes[target.mode];
    if (!entry || !surface) throw new MiniappContractError('MODE_UNSUPPORTED');
    if (!checkMiniappCompatibility(snapshot.manifest, options.host).compatible)
        throw new MiniappContractError('INCOMPATIBLE_API');
    if (target.mode === 'conversation_app' && options.conversationId === undefined)
        return { status: 'requires-conversation' };
    if (
        options.conversationId !== undefined &&
        (!Number.isSafeInteger(options.conversationId) || options.conversationId <= 0)
    )
        throw new MiniappContractError('INVALID_PARAMS');

    const fixed = copyJsonObject(
        options.fixedBindings === undefined ? {} : options.fixedBindings,
        'INVALID_PARAMS'
    );
    const resolve = createMiniappParameterResolver(
        entry.parameters ?? {
            schema: { type: 'object', properties: {}, additionalProperties: false },
        }
    );
    const parameters = resolve(options.arguments === undefined ? {} : options.arguments, fixed);
    const missing = snapshot.manifest.permissions.filter(
        (permission) => !options.grantedPermissions.includes(permission)
    );
    if (missing.length) return freezeJson({ status: 'requires-permissions', permissions: missing });
    return freezeJson({
        status: 'ready',
        target: { ...target },
        entry: surface.entry,
        instancePolicy: surface.instancePolicy,
        parameters,
        fixedKeys: Object.keys(fixed).sort(),
        ...(target.mode === 'conversation_app' ? { conversationId: options.conversationId } : {}),
    });
}
