import { mockWindows } from '@tauri-apps/api/mocks';
import {
    closeTestDatabases,
    openMigratedDatabase,
    routeQueriesTo,
} from '@tests/database/sqliteHarness';
import { network } from '@tests/utils/agentWindow';
import { mockTauriCommand } from '@tests/utils/tauri';
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { type App, defineComponent, h } from 'vue';

import { useModelMetadataApi } from '@/app/api/models/metadata';
import { initializeApp } from '@/app/bootstrap';
import { resetObservabilityForTests } from '@/platform/diagnostics';
import router from '@/router';

// Runtime mode is immutable for a window; this file starts its own E2E window.
const metadataReady = Promise.withResolvers<boolean>();
router.addRoute({
    path: '/e2e-bootstrap-fixture',
    component: defineComponent(() => {
        void useModelMetadataApi().isMissing().then(metadataReady.resolve, metadataReady.reject);
        return () => h('div', { 'data-testid': 'e2e-frame' }, 'Ready');
    }),
});
const realOpen = window.open;
const observeListeners = (target: EventTarget) => vi.spyOn(target, 'addEventListener');
let windowListeners: ReturnType<typeof observeListeners> | undefined;
let documentListeners: ReturnType<typeof observeListeners> | undefined;
let database: ReturnType<typeof openMigratedDatabase>;

afterEach(async () => {
    window.dispatchEvent(new Event('pagehide'));
    await flushPromises();
    (
        document.getElementById('app') as (HTMLElement & { __vue_app__?: App }) | null
    )?.__vue_app__?.unmount();
    resetObservabilityForTests();
    for (const [target, listeners] of [
        [window, windowListeners],
        [document, documentListeners],
    ] as const) {
        for (const [event, handler, options] of listeners?.mock.calls ?? [])
            if (handler) target.removeEventListener(event, handler, options);
        listeners?.mockRestore();
    }
    window.open = realOpen;
    document.body.innerHTML = '';
    closeTestDatabases();
    vi.useRealTimers();
});

beforeEach(async () => {
    database = openMigratedDatabase();
    routeQueriesTo(database);
    database.exec(
        "INSERT INTO settings (key,value) VALUES ('language','en-US'),('app_update_auto_check','false')"
    );
    mockWindows('main');
    mockTauriCommand('get_runtime_info', { isE2eTestMode: true });
    mockTauriCommand('get_app_directory_path', '/fixture/fonts');
    mockTauriCommand('mcp_get_all_client_statuses', []);
    mockTauriCommand('computer_use_list_tools', []);
    mockTauriCommand('agent_skills_discover_system_files', []);
    mockTauriCommand('agent_skills_discover_user_files', []);
    network.respondToDiscovery = async () => new Response(null, { status: 304 });
    document.body.innerHTML = '<div id="app"></div>';
    await router.replace('/e2e-bootstrap-fixture');
    windowListeners = observeListeners(window);
    documentListeners = observeListeners(document);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await initializeApp();
    expect(await metadataReady.promise).toBe(true);
    await flushPromises();
});

it('user waits in an isolated test session and startup plus periodic maintenance leave its catalog and network untouched', async () => {
    await vi.advanceTimersByTimeAsync(12 * 60 * 60 * 1000);
    expect(document.querySelector('[data-testid="e2e-frame"]')?.textContent).toBe('Ready');
    expect(network.discovery).toEqual([]);
    expect(database.prepare('SELECT count(*) AS n FROM llm_metadata').get()).toEqual({ n: 0 });
    expect(
        database
            .prepare("SELECT value FROM statistics WHERE key = 'model_metadata_last_checked_at'")
            .get()
    ).toBeUndefined();
});
