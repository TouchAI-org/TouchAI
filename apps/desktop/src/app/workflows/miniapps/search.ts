// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import { z } from 'zod';

import type {
    MiniappSearchActionHandler,
    MiniappSearchAuthority,
    MiniappSearchHost,
    MiniappSearchProvider,
} from '@/app/workflows/miniapps/contracts';
import { createMiniappCatalog } from '@/modules/miniapps';
import { type MiniappInstalledSnapshot, prepareMiniappLaunch } from '@/modules/miniapps';
import { MINIAPP_MODES } from '@/modules/miniapps';
import { awaitSearch } from '@/modules/search';
import { MiniappContractError } from '@/types/miniapp/errors';
import { copyBoundedJson, freezeJson } from '@/types/miniapp/json';

const kindsSchema = z.array(z.enum(['text', 'file', 'image'])).max(3);
const cursorSchema = z
    .object({
        scope: z.string().uuid(),
        generation: z.number().int().nonnegative(),
        epoch: z.number().int().nonnegative(),
        query: z.string().max(512),
        inputKinds: kindsSchema,
        offset: z
            .number()
            .int()
            .min(1)
            .max(256 * 64),
    })
    .strict();
const actionSchema = z
    .object({
        kind: z.literal('miniapp.launch'),
        appId: z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/u),
        revisionId: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
        contributionId: z.string().min(1).max(96),
        entryId: z.string().min(1).max(96),
        mode: z.enum(MINIAPP_MODES),
    })
    .strict();
const invocationSchema = z
    .object({
        input: z
            .object({
                text: z.string().max(65536).optional(),
                files: z
                    .array(
                        z
                            .object({
                                id: z.string().min(1).max(256),
                                name: z.string().min(1).max(256),
                                kind: z.enum(['file', 'image']),
                            })
                            .strict()
                    )
                    .max(64),
            })
            .strict()
            .optional(),
        conversationId: z.number().int().positive().optional(),
        draftVersion: z.number().int().nonnegative().optional(),
    })
    .strict();

/** One adapter per trusted search host. No guest execution, registry or dispatcher is owned here. */
export function createMiniappSearchIntegration(
    host: MiniappSearchHost,
    authority: MiniappSearchAuthority,
    snapshots: readonly MiniappInstalledSnapshot[] = []
) {
    const catalog = createMiniappCatalog(snapshots);
    const scope = crypto.randomUUID();
    let generation = 0;
    let disposed = false;
    let pending = 0;
    let scopeController = new AbortController();

    const provider: MiniappSearchProvider = {
        id: 'miniapps',
        intents: ['launcher'],
        async search(request) {
            if (disposed) throw new MiniappContractError('APP_UNAVAILABLE');
            request.signal.throwIfAborted();
            if (request.intent !== 'launcher') return { items: [], total: 0 };
            const kinds = kindsSchema.safeParse(request.inputKinds ?? []);
            if (!kinds.success || !Number.isSafeInteger(request.epoch) || request.epoch < 0)
                throw new MiniappContractError('INVALID_PARAMS');
            const inputKinds = [...new Set(kinds.data)].sort();
            let offset = 0;
            if (request.cursor !== undefined) {
                try {
                    if (request.cursor.length > 4096) throw new Error();
                    const cursor = cursorSchema.parse(JSON.parse(request.cursor));
                    if (
                        cursor.scope !== scope ||
                        cursor.generation !== generation ||
                        cursor.epoch !== request.epoch ||
                        cursor.query !== request.query ||
                        JSON.stringify(cursor.inputKinds) !== JSON.stringify(inputKinds)
                    )
                        throw new Error();
                    offset = cursor.offset;
                } catch {
                    throw new MiniappContractError('STALE_RESULT');
                }
            }
            const page = catalog.page(request.query, request.limit, offset, inputKinds);
            const next = offset + page.items.length;
            return freezeJson({
                ...page,
                ...(next < page.total
                    ? {
                          nextCursor: JSON.stringify({
                              scope,
                              generation,
                              epoch: request.epoch,
                              query: request.query,
                              inputKinds,
                              offset: next,
                          }),
                      }
                    : {}),
            });
        },
    };

    const handler: MiniappSearchActionHandler = async (rawAction, context) => {
        if (disposed || context.intent !== 'launcher') return { status: 'unavailable' };
        if (context.signal.aborted) return { status: 'cancelled' };
        if (pending >= 32) return { status: 'unavailable' };
        const startedGeneration = generation;
        const controller = new AbortController();
        const signals = [context.signal, scopeController.signal];
        const abort = () => controller.abort();
        for (const source of signals) {
            if (source.aborted) abort();
            else source.addEventListener('abort', abort, { once: true });
        }
        const signal = controller.signal;
        const invalidated = () => disposed || generation !== startedGeneration;
        const stopped = () => ({
            status: invalidated() ? ('unavailable' as const) : ('cancelled' as const),
        });
        pending += 1;
        let work: Promise<unknown> | undefined;
        try {
            const action = freezeJson(
                actionSchema.parse(copyBoundedJson(rawAction, 'INVALID_PARAMS'))
            );
            const input = context.input === undefined ? undefined : { ...context.input };
            // Search snapshots may include an explicit undefined for this optional field.
            if (input?.text === undefined && input) delete input.text;
            const invocation = freezeJson(
                invocationSchema.parse(
                    copyBoundedJson(
                        {
                            ...(input === undefined ? {} : { input }),
                            ...(context.conversation == null
                                ? {}
                                : { conversationId: context.conversation.sessionId }),
                            ...(context.draftVersion === undefined
                                ? {}
                                : { draftVersion: context.draftVersion }),
                        },
                        'INVALID_PARAMS'
                    )
                )
            );
            const preparation = authority.prepare(action, invocation, signal);
            work = preparation;
            const prepared = await awaitSearch(preparation, signal);
            if (signal.aborted || invalidated()) return stopped();
            if (prepared === null) return { status: 'cancelled' };
            if (!prepared) throw new MiniappContractError('INVALID_SNAPSHOT');
            const resolvedInvocation = freezeJson({
                ...invocation,
                ...((invocation.conversationId ?? prepared.conversationId) === undefined
                    ? {}
                    : {
                          conversationId: invocation.conversationId ?? prepared.conversationId,
                      }),
            });
            const preflight = prepareMiniappLaunch(prepared.snapshot, action, {
                ...prepared,
                conversationId: resolvedInvocation.conversationId,
            });
            if (preflight.status !== 'ready') return { status: preflight.status };
            const accepts = prepared.snapshot.manifest.contributes.search.find(
                (contribution) => contribution.id === action.contributionId
            )!.accepts;
            if (
                (invocation.input?.text !== undefined && !accepts.includes('text')) ||
                invocation.input?.files.some((file) => !accepts.includes(file.kind))
            )
                return { status: 'unsupported' };
            if (signal.aborted || invalidated()) return stopped();
            // Native launch owns races with revoke/disable, not the frontend preflight.
            const launch = authority.launch(
                { target: action, invocation: resolvedInvocation, preflight },
                signal
            );
            work = launch;
            return await launch;
        } catch (error) {
            if (signal.aborted || invalidated()) return stopped();
            if (error instanceof z.ZodError)
                throw new MiniappContractError('INVALID_PARAMS', [
                    { path: '', reason: 'invalid-search-activation' },
                ]);
            if (
                error instanceof MiniappContractError &&
                ['APP_UNAVAILABLE', 'STALE_RESULT', 'INCOMPATIBLE_API'].includes(error.code)
            )
                return { status: 'unavailable' };
            if (error instanceof MiniappContractError && error.code === 'MODE_UNSUPPORTED')
                return { status: 'unsupported' };
            // SearchService owns error reporting; unexpected failures must retain their diagnostics.
            throw error;
        } finally {
            for (const source of signals) source.removeEventListener('abort', abort);
            // A cancelled UI wait does not release the slot of unfinished native work.
            const release = () => {
                pending -= 1;
            };
            if (work) void work.then(release, release);
            else release();
        }
    };

    const registration = host.providers.registerProvider(provider);
    let actionRegistration: { dispose(): void };
    try {
        actionRegistration = host.actions.register('miniapp.launch', handler);
    } catch (error) {
        disposed = true;
        registration.dispose();
        throw error;
    }
    return {
        replace(next: readonly MiniappInstalledSnapshot[]) {
            if (disposed) throw new MiniappContractError('APP_UNAVAILABLE');
            catalog.replace(next);
            generation += 1;
            const previous = scopeController;
            scopeController = new AbortController();
            previous.abort();
            registration.invalidate();
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            scopeController.abort();
            try {
                registration.dispose();
            } finally {
                actionRegistration.dispose();
            }
        },
    };
}
