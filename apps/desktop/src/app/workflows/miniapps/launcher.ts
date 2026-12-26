// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import type {
    MiniappSearchHost,
    MiniappSearchInvocation,
} from '@/app/workflows/miniapps/contracts';
import { miniappConversations } from '@/app/workflows/miniapps/conversationHost';
import { createMiniappSearchIntegration } from '@/app/workflows/miniapps/search';
import {
    captureMiniappSearchFiles,
    persistMiniappSearchFiles,
} from '@/app/workflows/miniapps/searchFiles';
import { AppEvent, eventService } from '@/app/workflows/windows/events';
import type { AttachmentIndex } from '@/modules/attachments';
import type { MiniappLaunchAction } from '@/modules/miniapps';
import { MINIAPP_HOST } from '@/modules/miniapps';
import { type MiniappInstalledApp, miniappManagement } from '@/modules/miniapps';
import { miniappRuntime } from '@/modules/miniapps';
import { log } from '@/platform/diagnostics/index';
import { MiniappContractError } from '@/types/miniapp/errors';

import type { ReviewMiniappLaunch } from './contracts';
export type { MiniappLaunchReview, MiniappLaunchSelection, ReviewMiniappLaunch } from './contracts';

function snapshot(app: MiniappInstalledApp) {
    return {
        appId: app.record.appId,
        revisionId: app.record.activeRevision,
        enabled: app.record.enabled,
        manifest: app.package.manifest,
        displayName: app.record.displayName,
    };
}
async function current(target: MiniappLaunchAction) {
    const catalog = await miniappManagement.catalog();
    const app = catalog.apps.find((app) => app.record.appId === target.appId);
    if (!app?.record.enabled) throw new MiniappContractError('APP_UNAVAILABLE');
    if (app.record.activeRevision !== target.revisionId)
        throw new MiniappContractError('STALE_RESULT');
    return app;
}

/** Mounted once by the main renderer. Shared SearchService owns queries and result actions. */
export function createMiniappLauncher(
    host: MiniappSearchHost,
    review: ReviewMiniappLaunch,
    theme: () => unknown,
    attachments: () => readonly AttachmentIndex[] = () => []
) {
    const capturedFiles = new WeakMap<
        NonNullable<MiniappSearchInvocation['input']>,
        readonly AttachmentIndex[]
    >();
    let disposed = false;
    let integration: ReturnType<typeof createMiniappSearchIntegration> | undefined;
    let unlisten: (() => void) | undefined;
    let refreshWork: Promise<void> | undefined;
    let dirty = false;
    let startWork: Promise<void> | undefined;
    function refresh() {
        dirty = true;
        if (refreshWork) return refreshWork;
        refreshWork = (async () => {
            while (dirty && !disposed) {
                dirty = false;
                const catalog = await miniappManagement.catalog();
                if (!disposed) integration?.replace(catalog.apps.map(snapshot));
            }
        })().finally(() => {
            refreshWork = undefined;
        });
        return refreshWork;
    }
    return {
        start() {
            if (disposed) return Promise.reject(new MiniappContractError('APP_UNAVAILABLE'));
            return (startWork ??= (async () => {
                const off = await eventService.on(AppEvent.MINIAPP_CATALOG_CHANGED, () => {
                    // Invalidate immediately: stale matches are unusable while native reload runs.
                    integration?.replace([]);
                    void refresh().catch((error) =>
                        log.warn('[Miniapp] Catalog refresh failed', error)
                    );
                });
                if (disposed) {
                    off();
                    return;
                }
                unlisten = off;
                try {
                    integration = createMiniappSearchIntegration(host, {
                        async prepare(target, invocation, signal) {
                            if (invocation.input?.files.length)
                                capturedFiles.set(
                                    invocation.input,
                                    captureMiniappSearchFiles(invocation.input.files, attachments())
                                );
                            const app = await current(target);
                            signal.throwIfAborted();
                            const entry = app.package.manifest.contributes.entries.find(
                                (entry) => entry.id === target.entryId
                            );
                            if (!entry?.modes[target.mode])
                                throw new MiniappContractError('MODE_UNSUPPORTED');
                            const missingPermissions = app.package.manifest.permissions.filter(
                                (permission) => !app.record.grants.permissions.includes(permission)
                            );
                            const needsReview = Boolean(
                                entry.parameters ||
                                missingPermissions.length ||
                                (target.mode === 'conversation_app' && !invocation.conversationId)
                            );
                            const selection = needsReview
                                ? await review({
                                      app,
                                      target,
                                      invocation,
                                      missingPermissions,
                                      signal,
                                  })
                                : {};
                            if (selection === null) return null;
                            signal.throwIfAborted();
                            return {
                                ...selection,
                                snapshot: snapshot(app),
                                host: MINIAPP_HOST,
                                grantedPermissions: app.record.grants.permissions,
                            };
                        },
                        async launch({ target, invocation, preflight }, signal) {
                            const app = await current(target);
                            signal.throwIfAborted();
                            const fixed = Object.fromEntries(
                                preflight.fixedKeys.map((key) => [key, preflight.parameters[key]])
                            );
                            const args = Object.fromEntries(
                                Object.entries(preflight.parameters).filter(
                                    ([key]) => !preflight.fixedKeys.includes(key)
                                )
                            );
                            const activation = {
                                contributionId: target.contributionId,
                                input: invocation.input,
                                selectedFiles: await persistMiniappSearchFiles(
                                    invocation.input
                                        ? (capturedFiles.get(invocation.input) ?? [])
                                        : [],
                                    signal
                                ),
                            };
                            signal.throwIfAborted();
                            if (target.mode === 'conversation_app') {
                                await miniappConversations.insert(
                                    app,
                                    target.entryId,
                                    preflight.conversationId!,
                                    args,
                                    fixed,
                                    crypto.randomUUID(),
                                    activation
                                );
                            } else
                                await miniappRuntime.openWindow(
                                    app,
                                    target.entryId,
                                    target.mode,
                                    args,
                                    fixed,
                                    theme(),
                                    activation
                                );
                            return { status: 'started' };
                        },
                    });
                    await refresh();
                } catch (error) {
                    integration?.dispose();
                    integration = undefined;
                    off();
                    unlisten = undefined;
                    throw error;
                }
            })().catch((error) => {
                startWork = undefined;
                throw error;
            }));
        },
        refresh,
        dispose() {
            if (disposed) return;
            disposed = true;
            unlisten?.();
            integration?.dispose();
        },
    };
}
