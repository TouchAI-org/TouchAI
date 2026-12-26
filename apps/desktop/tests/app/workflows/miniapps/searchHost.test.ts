import { flushPromises } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import type { MiniappSearchAuthority } from '@/app/workflows/miniapps/contracts';
import { createMiniappSearchIntegration } from '@/app/workflows/miniapps/search';
import { parseMiniappManifest } from '@/modules/miniapps';
import { SearchActionDispatcher, SearchProviderRegistry } from '@/modules/search';

import { host, loanManifest, packageFiles, revision } from '../../../fixtures/miniapps/fixtures';

function setup() {
    const snapshot = {
        appId: 'app-loan',
        revisionId: revision,
        enabled: true,
        manifest: parseMiniappManifest(loanManifest(), packageFiles),
    };
    const prepared = {
        snapshot,
        host,
        arguments: { principal: 100 },
        grantedPermissions: ['storage:instance'],
    };
    const launches: unknown[] = [];
    const authority: MiniappSearchAuthority = {
        prepare: async () => prepared,
        launch: async (request) => {
            launches.push(request);
            return { status: 'started' };
        },
    };
    const providers = new SearchProviderRegistry();
    const actions = new SearchActionDispatcher();
    const integration = createMiniappSearchIntegration({ providers, actions }, authority, [
        snapshot,
    ]);
    const session = providers.createSession();
    return { snapshot, prepared, authority, launches, integration, session, actions };
}

describe('given Miniapp is registered with the actual shared search host', () => {
    it('user opens an entry with Enter while Tab has no launch action', async () => {
        const app = setup();
        try {
            const result = await app.session.search({ query: 'loan', intent: 'launcher' });
            const match = result.items[0]!;
            const context = {
                signal: new AbortController().signal,
                input: { text: 'selected text', files: [] },
            };
            expect(await app.session.activate(match, 'completion', app.actions, context)).toEqual({
                status: 'unsupported',
            });
            expect(app.launches).toEqual([]);
            expect(await app.session.activate(match, 'primary', app.actions, context)).toEqual({
                status: 'started',
            });
            expect(app.launches).toEqual([
                expect.objectContaining({
                    invocation: { input: { text: 'selected text', files: [] } },
                }),
            ]);
        } finally {
            app.session.dispose();
            app.integration.dispose();
        }
    });

    it('user pages all entries and cannot activate a result removed by package replacement', async () => {
        const app = setup();
        try {
            app.integration.replace(
                Array.from({ length: 3 }, (_, index) => ({
                    ...app.snapshot,
                    appId: `app-${index}`,
                }))
            );
            const result = await app.session.search({
                query: 'loan',
                intent: 'launcher',
                limit: 2,
            });
            expect(result.items).toHaveLength(2);
            await app.session.loadMore('miniapps');
            expect(app.session.snapshot.items).toHaveLength(3);
            app.integration.replace([]);
            await flushPromises();
            expect(app.session.snapshot.items).toEqual([]);
            expect(
                await app.session.activate(result.items[0]!, 'primary', app.actions, {
                    signal: new AbortController().signal,
                })
            ).toEqual({ status: 'unavailable' });
            expect(app.launches).toEqual([]);
        } finally {
            app.session.dispose();
            app.integration.dispose();
        }
    });

    it('user cancels slow preparation promptly without releasing its native work slot early', async () => {
        const app = setup();
        const finishes: ((value: typeof app.prepared) => void)[] = [];
        app.authority.prepare = () => new Promise((resolve) => finishes.push(resolve));
        try {
            const result = await app.session.search({ query: 'loan', intent: 'launcher' });
            for (let index = 0; index < 32; index += 1) {
                const controller = new AbortController();
                let outcome: unknown;
                void app.session
                    .activate(result.items[0]!, 'primary', app.actions, {
                        signal: controller.signal,
                    })
                    .then((result) => {
                        outcome = result;
                    });
                controller.abort();
                await flushPromises();
                expect(outcome).toEqual({ status: 'cancelled' });
            }
            expect(
                await app.session.activate(result.items[0]!, 'primary', app.actions, {
                    signal: new AbortController().signal,
                })
            ).toEqual({ status: 'unavailable' });
            expect(app.launches).toEqual([]);
            for (const finish of finishes) finish(app.prepared);
            await flushPromises();
            app.authority.prepare = async () => app.prepared;
            expect(
                await app.session.activate(result.items[0]!, 'primary', app.actions, {
                    signal: new AbortController().signal,
                })
            ).toEqual({ status: 'started' });
        } finally {
            for (const finish of finishes) finish(app.prepared);
            app.session.dispose();
            app.integration.dispose();
        }
    });

    it('user retains a committed native launch outcome when cancelling after dispatch', async () => {
        const app = setup();
        let finish!: (value: { status: 'started' }) => void;
        app.authority.launch = () =>
            new Promise((resolve) => {
                finish = resolve;
            });
        try {
            const result = await app.session.search({ query: 'loan', intent: 'launcher' });
            const controller = new AbortController();
            const pending = app.session.activate(result.items[0]!, 'primary', app.actions, {
                signal: controller.signal,
            });
            await flushPromises();
            controller.abort();
            finish({ status: 'started' });
            expect(await pending).toEqual({ status: 'started' });
        } finally {
            app.session.dispose();
            app.integration.dispose();
        }
    });

    it('user can activate an entry on a supported browser without newer cancellation helpers', async () => {
        const app = setup();
        const descriptor = Object.getOwnPropertyDescriptor(AbortSignal, 'any');
        Object.defineProperty(AbortSignal, 'any', { value: undefined, configurable: true });
        try {
            const result = await app.session.search({ query: 'loan', intent: 'launcher' });
            expect(
                await app.session.activate(result.items[0]!, 'primary', app.actions, {
                    signal: new AbortController().signal,
                })
            ).toEqual({ status: 'started' });
        } finally {
            if (descriptor) Object.defineProperty(AbortSignal, 'any', descriptor);
            else Reflect.deleteProperty(AbortSignal, 'any');
            app.session.dispose();
            app.integration.dispose();
            vi.restoreAllMocks();
        }
    });
});
