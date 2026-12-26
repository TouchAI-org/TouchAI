import { mountComposable } from '@tests/utils/composables';
import { provideTestMiniapps } from '@tests/utils/miniappHost';
import { flushPromises } from '@vue/test-utils';
import { beforeEach, expect, it } from 'vitest';
import { ref } from 'vue';

import { useMiniappSearchHost } from '@/composables/useMiniappSearchHost';
import { SearchActionDispatcher, SearchProviderRegistry } from '@/modules/search';
import { dispatchVisualReplyThemeChange } from '@/utils/visualReply/theme';

import { installationFixture, revision } from '../fixtures/miniapps/fixtures';
import { getLastTauriInvokeCall, getTauriInvokeCalls, mockTauriCommand } from '../utils/tauri';

beforeEach(() => mockTauriCommand('miniapp_claim_surface', null));

it.each(['hide', 'query', 'unmount'] as const)(
    'user given a pending launch review when %s occurs then it cancels without opening code',
    async (action) => {
        const app = installationFixture();
        mockTauriCommand('miniapp_restore_windows', {
            instances: [],
            diagnostics: [],
            truncated: false,
        });
        mockTauriCommand('miniapp_read_catalog', {
            apps: [
                {
                    ...app,
                    record: {
                        ...app.record,
                        enabled: true,
                        grants: { revision, permissions: ['storage:instance'] },
                    },
                },
            ],
            diagnostics: [],
            truncated: false,
        });
        const ready = ref(true),
            active = ref(true);
        const providers = new SearchProviderRegistry(),
            actions = new SearchActionDispatcher();
        const mounted = await mountComposable(
            () =>
                useMiniappSearchHost({
                    ready,
                    active,
                    onError: (error) => {
                        throw error;
                    },
                }),
            (app) => provideTestMiniapps(app, { providers, actions })
        );
        const session = providers.createSession();
        try {
            await flushPromises();
            const results = await session.search({ query: 'loan', intent: 'launcher' });
            expect(results.items).toHaveLength(1);
            const pending = session.activate(results.items[0]!, 'primary', actions, {
                signal: new AbortController().signal,
            });
            await flushPromises();
            expect(mounted.result.request.value?.target.entryId).toBe('planner');
            if (action === 'hide') active.value = false;
            else if (action === 'query')
                await session.search({ query: 'other', intent: 'launcher' });
            else mounted.unmount();
            await flushPromises();
            expect(await pending).toEqual({
                status: action === 'unmount' ? 'unavailable' : 'cancelled',
            });
            expect(mounted.result.request.value).toBeNull();
            expect(getTauriInvokeCalls('miniapp_open_window')).toEqual([]);
        } finally {
            if (action !== 'unmount') mounted.unmount();
            session.dispose();
        }
    }
);

it('user given the main host when public theme variables change then existing app windows update and stop receiving updates after unmount', async () => {
    mockTauriCommand('miniapp_restore_windows', {
        instances: [],
        diagnostics: [],
        truncated: false,
    });
    mockTauriCommand('miniapp_read_catalog', { apps: [], diagnostics: [], truncated: false });
    mockTauriCommand('miniapp_update_theme', null);
    const providers = new SearchProviderRegistry(),
        actions = new SearchActionDispatcher();
    const mounted = await mountComposable(
        () =>
            useMiniappSearchHost({
                ready: ref(true),
                active: ref(true),
                onError: (error) => {
                    throw error;
                },
            }),
        (app) => provideTestMiniapps(app, { providers, actions })
    );
    const root = document.documentElement;
    const previous = root.style.getPropertyValue('--color-text-primary');
    try {
        await flushPromises();
        root.style.setProperty('--color-text-primary', '#123456');
        dispatchVisualReplyThemeChange();
        await flushPromises();
        expect(getLastTauriInvokeCall('miniapp_update_theme')?.payload).toMatchObject({
            theme: { '--touchai-color-text-primary': '#123456' },
        });
        mounted.unmount();
        root.style.setProperty('--color-text-primary', '#abcdef');
        dispatchVisualReplyThemeChange();
        await flushPromises();
        expect(getLastTauriInvokeCall('miniapp_update_theme')?.payload).toMatchObject({
            theme: { '--touchai-color-text-primary': '#123456' },
        });
    } finally {
        mounted.unmount();
        if (previous) root.style.setProperty('--color-text-primary', previous);
        else root.style.removeProperty('--color-text-primary');
    }
});
