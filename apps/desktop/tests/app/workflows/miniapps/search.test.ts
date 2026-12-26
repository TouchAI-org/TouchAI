import { describe, expect, it } from 'vitest';

import type {
    MiniappSearchActivation,
    MiniappSearchAuthority,
    MiniappSearchHost,
    MiniappSearchProvider,
} from '@/app/workflows/miniapps/contracts';
import { createMiniappSearchIntegration } from '@/app/workflows/miniapps/search';
import { parseMiniappManifest } from '@/modules/miniapps';

import {
    action,
    host,
    loanManifest,
    nextRevision,
    packageFiles,
    revision,
} from '../../../fixtures/miniapps/fixtures';

function app(appId = 'app-loan') {
    return {
        appId,
        revisionId: revision,
        enabled: true,
        manifest: parseMiniappManifest(loanManifest(), packageFiles),
    };
}

function searchHost() {
    let provider: MiniappSearchProvider | undefined;
    let handler: Parameters<MiniappSearchHost['actions']['register']>[1] | undefined;
    let invalidated = false;
    const search: MiniappSearchHost = {
        providers: {
            registerProvider(next) {
                if (provider) throw new Error('Duplicate provider');
                provider = next;
                let isDisposed = false;
                return {
                    invalidate() {
                        invalidated = true;
                    },
                    dispose() {
                        isDisposed = true;
                        provider = undefined;
                    },
                    get isDisposed() {
                        return isDisposed;
                    },
                };
            },
        },
        actions: {
            register(_kind, next) {
                if (handler) throw new Error('Duplicate handler');
                handler = next;
                return {
                    dispose() {
                        handler = undefined;
                    },
                };
            },
        },
    };
    return {
        search,
        get provider() {
            return provider;
        },
        get handler() {
            return handler;
        },
        get invalidated() {
            return invalidated;
        },
    };
}

function request(query = 'loan', extras = {}) {
    return {
        query,
        intent: 'launcher' as const,
        epoch: 1,
        limit: 2,
        signal: new AbortController().signal,
        ...extras,
    };
}

function activation(overrides: Partial<MiniappSearchActivation> = {}): MiniappSearchActivation {
    return {
        query: 'loan',
        intent: 'launcher',
        epoch: 1,
        signal: new AbortController().signal,
        ...overrides,
    };
}

function authority(snapshot = app()): MiniappSearchAuthority {
    return {
        async prepare() {
            return {
                snapshot,
                host,
                grantedPermissions: ['storage:instance'],
                arguments: { principal: 100 },
            };
        },
        async launch() {
            return { status: 'started' };
        },
    };
}

describe('given Miniapp contributes to the shared search host', () => {
    it('user sees application actions in the Miniapp group without a completion action', async () => {
        const boundary = searchHost();
        createMiniappSearchIntegration(boundary.search, authority(), [app()]);
        expect(boundary.provider?.id).toBe('miniapps');
        const page = await boundary.provider!.search(request());
        expect(page).toEqual({
            items: [
                expect.objectContaining({
                    group: 'miniapp',
                    label: 'Loan planner',
                    primaryAction: action,
                }),
            ],
            total: 1,
        });
        expect(page.items[0]).not.toHaveProperty('completionAction');
        expect(await boundary.provider!.search({ ...request(), intent: 'file-reference' })).toEqual(
            { items: [], total: 0 }
        );
    });

    it('user can page through every matching app beyond the old search limit without duplication', async () => {
        const boundary = searchHost();
        const template = app();
        const apps = Array.from({ length: 205 }, (_, i) => ({
            ...template,
            appId: `app-${String(i).padStart(3, '0')}`,
        }));
        createMiniappSearchIntegration(boundary.search, authority(), apps);
        const first = await boundary.provider!.search(request('loan', { limit: 200 }));
        const second = await boundary.provider!.search(
            request('loan', { limit: 200, cursor: first.nextCursor })
        );
        expect(first.total).toBe(205);
        expect(first.items).toHaveLength(200);
        expect(second.items).toHaveLength(5);
        expect(second.nextCursor).toBeUndefined();
        expect(new Set([...first.items, ...second.items].map((item) => item.id)).size).toBe(205);
    });

    it('user sees only compatible declared input kinds when selecting attachment tools', async () => {
        const source = loanManifest();
        source.contributes.search[0]!.accepts = ['text', 'image'];
        const boundary = searchHost();
        createMiniappSearchIntegration(boundary.search, authority(), [
            app(),
            { ...app('app-image'), manifest: parseMiniappManifest(source, packageFiles) },
        ]);
        const page = await boundary.provider!.search(request('loan', { inputKinds: ['image'] }));
        expect(page.items.map((item) => item.id)).toEqual(['app-image/open-planner']);
        expect(await boundary.provider!.search(request('loan', { inputKinds: ['file'] }))).toEqual({
            items: [],
            total: 0,
        });
    });

    it('user cannot reuse pagination after a query or catalog generation changes', async () => {
        const boundary = searchHost();
        const integration = createMiniappSearchIntegration(boundary.search, authority(), [
            app(),
            app('app-second'),
        ]);
        const page = await boundary.provider!.search(request('loan', { limit: 1 }));
        await expect(
            boundary.provider!.search(request('planner', { limit: 1, cursor: page.nextCursor }))
        ).rejects.toMatchObject({ code: 'STALE_RESULT' });
        await expect(
            boundary.provider!.search(
                request('loan', { limit: 1, inputKinds: ['text'], cursor: page.nextCursor })
            )
        ).rejects.toMatchObject({ code: 'STALE_RESULT' });
        integration.replace([{ ...app(), revisionId: nextRevision }]);
        expect(boundary.invalidated).toBe(true);
        await expect(
            boundary.provider!.search(request('loan', { limit: 1, cursor: page.nextCursor }))
        ).rejects.toMatchObject({ code: 'STALE_RESULT' });
    });

    it('user retains valid results when a malformed replacement is rejected', async () => {
        const boundary = searchHost();
        const integration = createMiniappSearchIntegration(boundary.search, authority(), [app()]);
        expect(() => integration.replace([app(), app()])).toThrowError();
        expect(boundary.invalidated).toBe(false);
        expect((await boundary.provider!.search(request())).items).toHaveLength(1);
    });

    it('user loses both search entry points when the integration is disposed repeatedly', async () => {
        const boundary = searchHost();
        const integration = createMiniappSearchIntegration(boundary.search, authority(), [app()]);
        const provider = boundary.provider!;
        const handler = boundary.handler!;
        integration.dispose();
        integration.dispose();
        expect(boundary.provider).toBeUndefined();
        expect(boundary.handler).toBeUndefined();
        await expect(provider.search(request())).rejects.toMatchObject({ code: 'APP_UNAVAILABLE' });
        expect(await handler(action, activation())).toEqual({ status: 'unavailable' });
    });

    it('user has no stranded provider when action registration fails', () => {
        const boundary = searchHost();
        boundary.search.actions.register('miniapp.launch', () => ({ status: 'unsupported' }));
        expect(() => createMiniappSearchIntegration(boundary.search, authority(), [app()])).toThrow(
            'Duplicate handler'
        );
        expect(boundary.provider).toBeUndefined();
    });
});

describe('given a user activates a Miniapp from shared search', () => {
    it('user launches with only the captured explicit input and conversation after delayed preparation', async () => {
        const manifest = loanManifest();
        manifest.contributes.search[0]!.accepts = ['text', 'file'];
        const snapshot = { ...app(), manifest: parseMiniappManifest(manifest, packageFiles) };
        const boundary = searchHost();
        const calls: unknown[] = [];
        let finish:
            | ((value: Awaited<ReturnType<MiniappSearchAuthority['prepare']>>) => void)
            | undefined;
        const backend: MiniappSearchAuthority = {
            prepare: (_target, input) => {
                calls.push(input);
                return new Promise((resolve) => {
                    finish = resolve;
                });
            },
            async launch(value) {
                calls.push(value);
                return { status: 'started' };
            },
        };
        createMiniappSearchIntegration(boundary.search, backend, [snapshot]);
        const input = {
            text: 'selected data',
            files: [{ id: 'attachment-1', name: 'data.csv', kind: 'file' as const }],
        };
        const conversation = { sessionId: 42 };
        const pending = boundary.handler!(
            action,
            activation({ input, conversation, draftVersion: 7 })
        );
        input.text = 'new draft';
        input.files[0]!.id = 'other';
        conversation.sessionId = 43;
        finish!({
            snapshot,
            host,
            grantedPermissions: ['storage:instance'],
            arguments: { principal: 100 },
        });
        expect(await pending).toEqual({ status: 'started' });
        expect(calls).toEqual([
            expect.objectContaining({
                input: {
                    text: 'selected data',
                    files: [{ id: 'attachment-1', name: 'data.csv', kind: 'file' }],
                },
                conversationId: 42,
                draftVersion: 7,
            }),
            expect.objectContaining({
                target: action,
                invocation: expect.objectContaining({
                    input: {
                        text: 'selected data',
                        files: [{ id: 'attachment-1', name: 'data.csv', kind: 'file' }],
                    },
                    conversationId: 42,
                    draftVersion: 7,
                }),
            }),
        ]);
        expect(calls[0]).not.toHaveProperty('query');
    });

    it('user opens a parameter-free tool without treating the search query as arguments', async () => {
        const source = loanManifest();
        Reflect.deleteProperty(source.contributes.entries[0]!, 'parameters');
        const snapshot = { ...app(), manifest: parseMiniappManifest(source, packageFiles) };
        const boundary = searchHost();
        const backend = authority(snapshot);
        backend.prepare = async (_target, captured) => {
            expect(captured.input).toBeUndefined();
            return { snapshot, host, grantedPermissions: ['storage:instance'] };
        };
        createMiniappSearchIntegration(boundary.search, backend, [snapshot]);
        expect(
            await boundary.handler!(action, activation({ query: 'large query that is not input' }))
        ).toEqual({ status: 'started' });
    });

    it.each(['cancel', 'replace', 'dispose'] as const)(
        'user does not launch after %s while preparation is pending',
        async (event) => {
            const boundary = searchHost();
            let finish:
                | ((value: Awaited<ReturnType<MiniappSearchAuthority['prepare']>>) => void)
                | undefined;
            let launched = false;
            const backend: MiniappSearchAuthority = {
                prepare: () =>
                    new Promise((resolve) => {
                        finish = resolve;
                    }),
                async launch() {
                    launched = true;
                    return { status: 'started' };
                },
            };
            const integration = createMiniappSearchIntegration(boundary.search, backend, [app()]);
            const controller = new AbortController();
            const pending = boundary.handler!(action, activation({ signal: controller.signal }));
            if (event === 'cancel') controller.abort();
            if (event === 'replace') integration.replace([]);
            if (event === 'dispose') integration.dispose();
            finish!({
                snapshot: app(),
                host,
                grantedPermissions: ['storage:instance'],
                arguments: { principal: 100 },
            });
            expect(await pending).toEqual({
                status: event === 'cancel' ? 'cancelled' : 'unavailable',
            });
            expect(launched).toBe(false);
        }
    );

    it('user sees a native permission change instead of a false frontend success', async () => {
        const boundary = searchHost();
        const backend = authority();
        backend.launch = async () => ({ status: 'requires-permissions' });
        createMiniappSearchIntegration(boundary.search, backend, [app()]);
        expect(await boundary.handler!(action, activation())).toEqual({
            status: 'requires-permissions',
        });
    });

    it('user receives a conversation requirement without launching or creating a conversation', async () => {
        const source = loanManifest();
        source.contributes.search[0]!.mode = 'conversation_app';
        const snapshot = { ...app(), manifest: parseMiniappManifest(source, packageFiles) };
        const boundary = searchHost();
        createMiniappSearchIntegration(boundary.search, authority(snapshot), [snapshot]);
        expect(
            await boundary.handler!({ ...action, mode: 'conversation_app' }, activation())
        ).toEqual({ status: 'requires-conversation' });
    });

    it('user when choosing a conversation for an unbound result launches into that exact selection', async () => {
        const source = loanManifest();
        source.contributes.search[0]!.mode = 'conversation_app';
        const snapshot = { ...app(), manifest: parseMiniappManifest(source, packageFiles) };
        const boundary = searchHost();
        const backend = authority(snapshot);
        backend.prepare = async () => ({
            snapshot,
            host,
            grantedPermissions: ['storage:instance'],
            arguments: { principal: 100 },
            conversationId: 42,
        });
        backend.launch = async ({ invocation, preflight }) => {
            expect(invocation.conversationId).toBe(42);
            expect(preflight.conversationId).toBe(42);
            return { status: 'started' };
        };
        createMiniappSearchIntegration(boundary.search, backend, [snapshot]);
        expect(
            await boundary.handler!({ ...action, mode: 'conversation_app' }, activation())
        ).toEqual({ status: 'started' });
    });

    it('user when cancelling the parameter chooser gets no launch or failure notification', async () => {
        const boundary = searchHost();
        const backend = authority();
        backend.prepare = async () => null;
        createMiniappSearchIntegration(boundary.search, backend, [app()]);
        expect(await boundary.handler!(action, activation())).toEqual({ status: 'cancelled' });
    });

    it('user sees unavailable when the authoritative revision changed before activation', async () => {
        const boundary = searchHost();
        createMiniappSearchIntegration(
            boundary.search,
            authority({ ...app(), revisionId: nextRevision }),
            [app()]
        );
        expect(await boundary.handler!(action, activation())).toEqual({ status: 'unavailable' });
    });

    it('user cannot deliver unaccepted attachments to a tool from an old search result', async () => {
        const boundary = searchHost();
        const backend = authority();
        let launched = false;
        backend.launch = async () => {
            launched = true;
            return { status: 'started' };
        };
        createMiniappSearchIntegration(boundary.search, backend, [app()]);
        expect(
            await boundary.handler!(
                action,
                activation({
                    input: { files: [{ id: 'image-1', name: 'image.png', kind: 'image' }] },
                })
            )
        ).toEqual({ status: 'unsupported' });
        expect(launched).toBe(false);
    });

    it('user gets a bounded field error without input values when activation metadata is malformed', async () => {
        const boundary = searchHost();
        createMiniappSearchIntegration(boundary.search, authority(), [app()]);
        await expect(
            boundary.handler!(action, activation({ draftVersion: -1 }))
        ).rejects.toMatchObject({
            code: 'INVALID_PARAMS',
            issues: [{ path: '', reason: 'invalid-search-activation' }],
        });
    });

    it('user gets native cancellation when an already dispatched launch is revoked', async () => {
        const boundary = searchHost();
        const backend = authority();
        let entered: (() => void) | undefined;
        const launched = new Promise<void>((resolve) => {
            entered = resolve;
        });
        backend.launch = (_value, signal) =>
            new Promise((_resolve, reject) => {
                signal.addEventListener('abort', () => reject(signal.reason), { once: true });
                entered!();
            });
        const integration = createMiniappSearchIntegration(boundary.search, backend, [app()]);
        const result = boundary.handler!(action, activation());
        await launched;
        integration.dispose();
        expect(await result).toEqual({ status: 'unavailable' });
    });

    it('user retains diagnostic errors when the native service fails unexpectedly', async () => {
        const boundary = searchHost();
        const backend = authority();
        backend.launch = async () => {
            throw new Error('native unavailable');
        };
        createMiniappSearchIntegration(boundary.search, backend, [app()]);
        await expect(boundary.handler!(action, activation())).rejects.toThrow('native unavailable');
    });
});
