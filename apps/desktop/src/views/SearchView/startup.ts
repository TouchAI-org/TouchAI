// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

type StartupTask = () => Promise<unknown>;

export interface SearchViewStartupDependencies {
    initializeSettings: StartupTask;
    initializeMcpStore: StartupTask;
    syncWindowPinState: StartupTask;
    syncSearchWindowState: StartupTask;
    isE2eTestMode: () => Promise<boolean>;
    autoConnectMcp: StartupTask;
    onReady: (ready: boolean) => void;
    logError?: (message: string, error: unknown) => void;
}

function logStartupError(
    dependencies: SearchViewStartupDependencies,
    message: string,
    error: unknown
): void {
    dependencies.logError?.(message, error);
}

function runBackgroundTask(
    dependencies: SearchViewStartupDependencies,
    message: string,
    task: StartupTask
): void {
    task().catch((error) => {
        logStartupError(dependencies, message, error);
    });
}

async function startMcpAutoConnect(dependencies: SearchViewStartupDependencies): Promise<void> {
    if (await dependencies.isE2eTestMode()) {
        return;
    }

    await dependencies.autoConnectMcp();
}

export interface SearchViewStartupSequence {
    initializeFirstPaint: () => Promise<boolean>;
    installE2eBridge: () => Promise<void>;
    prepareSurface: () => Promise<boolean>;
    isDisposed: () => boolean;
    logError?: (message: string, error: unknown) => void;
}

/**
 * Prepares the native surface first, then installs the E2E bridge.
 *
 * The bridge is a test-only hook, so it must not be lost when the native surface
 * has nothing to commit. After a renderer restart the host can have no pending
 * show preparation, and `mark_search_window_ready` answers null; skipping the
 * bridge then left it absent for the rest of the session and every spec failed
 * at `waitForE2eBridge` (#970). A committed surface keeps the old ordering, so
 * specs still observe a prepared surface when one was pending.
 */
export async function startSearchView(sequence: SearchViewStartupSequence): Promise<void> {
    const firstPaintReady = await sequence.initializeFirstPaint();
    if (!firstPaintReady || sequence.isDisposed()) return;

    await sequence.prepareSurface();
    if (sequence.isDisposed()) return;

    await sequence.installE2eBridge().catch((error: unknown) => {
        sequence.logError?.('[SearchView] Failed to install the E2E bridge:', error);
    });
}

export async function initializeSearchViewForFirstPaint(
    dependencies: SearchViewStartupDependencies
): Promise<void> {
    try {
        dependencies.onReady(false);
        await dependencies.initializeSettings();
        await dependencies.syncSearchWindowState();
        dependencies.onReady(true);

        runBackgroundTask(
            dependencies,
            '[SearchView] Failed to initialize MCP store:',
            dependencies.initializeMcpStore
        );
        runBackgroundTask(
            dependencies,
            '[SearchView] Failed to sync window pin state on initialize:',
            dependencies.syncWindowPinState
        );
        runBackgroundTask(dependencies, '[SearchView] Failed to auto-connect MCP servers:', () =>
            startMcpAutoConnect(dependencies)
        );
    } catch (error) {
        logStartupError(dependencies, '[SearchView] Failed to initialize dependencies:', error);
        dependencies.onReady(false);
    }
}
