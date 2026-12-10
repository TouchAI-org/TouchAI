import { describe, expect, it, vi } from 'vitest';

import { initializeSearchViewForFirstPaint, startSearchView } from '@/views/SearchView/startup';

function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((innerResolve) => {
        resolve = innerResolve;
    });
    return { promise, resolve };
}

describe('initializeSearchViewForFirstPaint', () => {
    it('marks the view ready after settings initialize without waiting for MCP warmup', async () => {
        const mcpWarmup = deferred();
        const readyStates: boolean[] = [];

        await initializeSearchViewForFirstPaint({
            initializeSettings: vi.fn(async () => undefined),
            initializeMcpStore: vi.fn(() => mcpWarmup.promise),
            syncWindowPinState: vi.fn(async () => undefined),
            syncSearchWindowState: vi.fn(async () => undefined),
            isE2eTestMode: vi.fn(async () => true),
            autoConnectMcp: vi.fn(async () => undefined),
            onReady: (ready) => readyStates.push(ready),
        });

        expect(readyStates).toEqual([false, true]);

        mcpWarmup.resolve();
    });

    it('waits for the native window layout state before marking the view ready', async () => {
        const windowStateSync = deferred();
        const readyStates: boolean[] = [];

        const initialization = initializeSearchViewForFirstPaint({
            initializeSettings: vi.fn(async () => undefined),
            initializeMcpStore: vi.fn(async () => undefined),
            syncWindowPinState: vi.fn(async () => undefined),
            syncSearchWindowState: vi.fn(() => windowStateSync.promise),
            isE2eTestMode: vi.fn(async () => true),
            autoConnectMcp: vi.fn(async () => undefined),
            onReady: (ready) => readyStates.push(ready),
        });

        await Promise.resolve();
        expect(readyStates).toEqual([false]);

        windowStateSync.resolve();
        await initialization;
        expect(readyStates).toEqual([false, true]);
    });

    it('keeps the view hidden when the native window layout state cannot be read', async () => {
        const error = new Error('window state failed');
        const logError = vi.fn();
        const readyStates: boolean[] = [];

        await initializeSearchViewForFirstPaint({
            initializeSettings: vi.fn(async () => undefined),
            initializeMcpStore: vi.fn(async () => undefined),
            syncWindowPinState: vi.fn(async () => undefined),
            syncSearchWindowState: vi.fn(async () => {
                throw error;
            }),
            isE2eTestMode: vi.fn(async () => true),
            autoConnectMcp: vi.fn(async () => undefined),
            onReady: (ready) => readyStates.push(ready),
            logError,
        });

        expect(readyStates).toEqual([false, false]);
        expect(logError).toHaveBeenCalledWith(
            '[SearchView] Failed to initialize dependencies:',
            error
        );
    });

    it('keeps the view hidden when the critical settings load fails', async () => {
        const error = new Error('settings failed');
        const logError = vi.fn();
        const readyStates: boolean[] = [];

        await initializeSearchViewForFirstPaint({
            initializeSettings: vi.fn(async () => {
                throw error;
            }),
            initializeMcpStore: vi.fn(async () => undefined),
            syncWindowPinState: vi.fn(async () => undefined),
            syncSearchWindowState: vi.fn(async () => undefined),
            isE2eTestMode: vi.fn(async () => true),
            autoConnectMcp: vi.fn(async () => undefined),
            onReady: (ready) => readyStates.push(ready),
            logError,
        });

        expect(readyStates).toEqual([false, false]);
        expect(logError).toHaveBeenCalledWith(
            '[SearchView] Failed to initialize dependencies:',
            error
        );
    });
});

describe('startSearchView', () => {
    it('user restarts the renderer when no native surface preparation is pending then still gets the E2E bridge', async () => {
        const installE2eBridge = vi.fn(async () => undefined);
        const prepareSurface = vi.fn(async () => false);

        await startSearchView({
            initializeFirstPaint: async () => true,
            installE2eBridge,
            prepareSurface,
            isDisposed: () => false,
        });

        expect(installE2eBridge).toHaveBeenCalledTimes(1);
        expect(prepareSurface).toHaveBeenCalledTimes(1);
    });

    it('user waits for the search surface while it is still preparing then gets the E2E bridge after it settles', async () => {
        const surface = deferred();
        const order: string[] = [];

        const started = startSearchView({
            initializeFirstPaint: async () => true,
            installE2eBridge: async () => {
                order.push('bridge');
            },
            prepareSurface: async () => {
                await surface.promise;
                order.push('surface');
                return true;
            },
            isDisposed: () => false,
        });

        await Promise.resolve();
        expect(order).toEqual([]);

        surface.resolve();
        await started;
        expect(order).toEqual(['surface', 'bridge']);
    });

    it('user closes the search view while the surface prepares then gets no E2E bridge', async () => {
        let disposed = false;
        const installE2eBridge = vi.fn(async () => undefined);

        await startSearchView({
            initializeFirstPaint: async () => true,
            installE2eBridge,
            prepareSurface: async () => {
                disposed = true;
                return false;
            },
            isDisposed: () => disposed,
        });

        expect(installE2eBridge).not.toHaveBeenCalled();
    });

    it('user starts the app when first paint never becomes ready then gets no E2E bridge', async () => {
        const installE2eBridge = vi.fn(async () => undefined);
        const prepareSurface = vi.fn(async () => true);

        await startSearchView({
            initializeFirstPaint: async () => false,
            installE2eBridge,
            prepareSurface,
            isDisposed: () => false,
        });

        expect(installE2eBridge).not.toHaveBeenCalled();
        expect(prepareSurface).not.toHaveBeenCalled();
    });

    it('user closes the search view while it starts then gets no E2E bridge', async () => {
        const installE2eBridge = vi.fn(async () => undefined);

        await startSearchView({
            initializeFirstPaint: async () => true,
            installE2eBridge,
            prepareSurface: async () => true,
            isDisposed: () => true,
        });

        expect(installE2eBridge).not.toHaveBeenCalled();
    });

    it('user starts the app when the E2E bridge install fails then still gets the search surface', async () => {
        const error = new Error('bridge failed');
        const logError = vi.fn();
        const prepareSurface = vi.fn(async () => true);

        await startSearchView({
            initializeFirstPaint: async () => true,
            installE2eBridge: async () => {
                throw error;
            },
            prepareSurface,
            isDisposed: () => false,
            logError,
        });

        expect(prepareSurface).toHaveBeenCalledTimes(1);
        expect(logError).toHaveBeenCalledWith(
            '[SearchView] Failed to install the E2E bridge:',
            error
        );
    });
});
