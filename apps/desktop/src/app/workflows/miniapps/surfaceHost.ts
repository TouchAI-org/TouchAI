// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import { persistMiniappReference } from '@database/queries/miniapps';
import equal from 'fast-deep-equal';
import { z } from 'zod';

import type {
    MiniappLaunchSelection,
    ReviewMiniappLaunch,
} from '@/app/workflows/miniapps/launcher';
import { AppEvent, eventService } from '@/app/workflows/windows/events';
import { getLocale } from '@/i18n';
import { miniappManagement } from '@/modules/miniapps';
import { MINIAPP_MODES } from '@/modules/miniapps';
import { createMiniappParameterResolver } from '@/modules/miniapps';
import { log } from '@/platform/diagnostics/index';
import { miniapps } from '@/platform/native/miniapps';
import { window as nativeWindow } from '@/platform/native/window';
import { parseMiniappReference } from '@/types/miniapp/conversation';
import { MiniappContractError } from '@/types/miniapp/errors';
import { copyBoundedJson } from '@/types/miniapp/json';

const target = z
    .object({
        appId: z.string().uuid(),
        revisionId: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
        entryId: z.string().min(1).max(96),
        mode: z.enum(MINIAPP_MODES),
    })
    .strict();
const jobSchema = z
    .object({
        id: z.string().uuid(),
        target,
        request: target
            .pick({ entryId: true, mode: true })
            .extend({
                arguments: z.record(z.string(), z.unknown()),
                fixedBindings: z.record(z.string(), z.unknown()),
            })
            .strict(),
    })
    .strict();

/** Native owns source identity; the main renderer owns explicit conversation selection. */
export async function startMiniappSurfaceHost(
    review: ReviewMiniappLaunch,
    theme: () => unknown,
    onError: (error: unknown) => void
): Promise<() => void> {
    let disposed = false,
        working = false,
        dirty = false;
    let current: AbortController | undefined;
    const execute = async (job: z.infer<typeof jobSchema>) => {
        const controller = new AbortController();
        current = controller;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let completed = false;
        let failure = false;
        const check = async () => {
            if (disposed || controller.signal.aborted) return false;
            if (!(await miniapps.surfaceActive(job.id))) {
                controller.abort();
                return false;
            }
            return !disposed && !controller.signal.aborted;
        };
        const heartbeat = async () => {
            try {
                if (await check())
                    timer = setTimeout(() => {
                        void heartbeat();
                    }, 1000);
            } catch {
                controller.abort();
            }
        };
        const deadline = setTimeout(() => controller.abort(), 180000);
        void heartbeat();
        try {
            if (job.request.entryId !== job.target.entryId || job.request.mode !== job.target.mode)
                throw new MiniappContractError('INVALID_SNAPSHOT');
            const catalog = await miniappManagement.catalog();
            if (!(await check())) return;
            const app = catalog.apps.find((app) => app.record.appId === job.target.appId);
            if (!app?.record.enabled || app.record.activeRevision !== job.target.revisionId)
                throw new MiniappContractError('STALE_RESULT');
            const entry = app.package.manifest.contributes.entries.find(
                (entry) => entry.id === job.target.entryId
            );
            if (!entry?.modes[job.target.mode]) throw new MiniappContractError('MODE_UNSUPPORTED');
            let selection: MiniappLaunchSelection | null = null;
            if (job.target.mode === 'conversation_app') {
                await nativeWindow.showSearchWindow();
                if (!(await check())) return;
                selection = await review({
                    app,
                    target: job.target,
                    invocation: {},
                    signal: controller.signal,
                    missingPermissions: app.package.manifest.permissions.filter(
                        (permission) => !app.record.grants.permissions.includes(permission)
                    ),
                    initialSelection: {
                        arguments: job.request.arguments,
                        fixedBindings: job.request.fixedBindings,
                    },
                });
                if (selection === null || !(await check())) return;
                if (
                    !Number.isSafeInteger(selection.conversationId) ||
                    selection.conversationId! < 1
                )
                    throw new MiniappContractError('INVALID_PARAMS');
            }
            const args = selection?.arguments ?? job.request.arguments;
            const fixed = selection?.fixedBindings ?? job.request.fixedBindings;
            const parameters = createMiniappParameterResolver(
                entry.parameters ?? {
                    schema: { type: 'object', properties: {}, additionalProperties: false },
                }
            )(args, fixed);
            if (!(await check())) return;
            const response = await miniapps.launchSurface(
                job.id,
                selection
                    ? {
                          sessionId: selection.conversationId!,
                          arguments: args,
                          fixedBindings: fixed,
                      }
                    : null,
                theme(),
                getLocale()
            );
            if (job.target.mode !== 'conversation_app') {
                z.object({ kind: z.literal('window') })
                    .strict()
                    .parse(response);
                completed = true;
                return;
            }
            const prepared = z
                .object({ kind: z.literal('conversation'), reference: z.unknown() })
                .strict()
                .parse(response);
            const reference = parseMiniappReference(prepared.reference);
            if (
                reference.appId !== job.target.appId ||
                reference.revisionId !== job.target.revisionId ||
                reference.entryId !== job.target.entryId ||
                reference.invocationId !== job.id ||
                !equal(reference.parameters, parameters) ||
                !equal(reference.fixedBindings, fixed)
            )
                throw new MiniappContractError('INVALID_SNAPSHOT');
            // This is the durable commit. Never retry with a new invocation identity.
            const partId = await persistMiniappReference(selection!.conversationId!, reference);
            await miniapps.completeSurface(job.id, { kind: 'conversation', partId });
            completed = true;
            await eventService.emit(AppEvent.MINIAPP_CONVERSATION_CHANGED, {
                sessionId: selection!.conversationId!,
            });
        } catch (error) {
            failure = true;
            if (!disposed && !controller.signal.aborted) onError(error);
        } finally {
            controller.abort();
            clearTimeout(deadline);
            clearTimeout(timer);
            if (current === controller) current = undefined;
            if (!completed) {
                try {
                    await miniapps.completeSurface(job.id, {
                        kind: failure ? 'failed' : 'cancelled',
                    });
                } catch {
                    if (!disposed) log.warn('[Miniapp] Surface request delivery unavailable');
                }
            }
        }
    };
    const drain = async () => {
        dirty = true;
        if (working || disposed) return;
        working = true;
        try {
            while (dirty && !disposed) {
                dirty = false;
                const raw = await miniapps.claimSurface();
                if (raw === null) continue;
                const job = jobSchema.parse(copyBoundedJson(raw, 'INVALID_SNAPSHOT'));
                if (disposed) {
                    await miniapps.completeSurface(job.id, { kind: 'cancelled' });
                    break;
                }
                await execute(job);
                dirty = true;
            }
        } catch (error) {
            if (!disposed) onError(error);
        } finally {
            working = false;
        }
    };
    const unlisten = await eventService.on(AppEvent.MINIAPP_SURFACE_REQUESTED, () => {
        void drain();
    });
    void drain();
    return () => {
        disposed = true;
        current?.abort();
        unlisten();
    };
}
