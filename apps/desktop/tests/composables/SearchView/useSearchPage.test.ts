import { mountComposable as mountBaseComposable } from '@tests/utils/composables';
import { createStartupNoticeFixture } from '@tests/utils/startupNotices';
import { mockTauriCommand } from '@tests/utils/tauri';
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { nextTick, ref } from 'vue';

import type { SearchSurfaceShownEvent } from '@/app/api/search/events';
import { AppEvent } from '@/app/api/search/events';
import { createSearchInteractionContext } from '@/views/SearchView/composables/searchInteraction';
import {
    useSearchPageController,
    useSearchPageLifecycle,
    useSearchWindowPin,
} from '@/views/SearchView/composables/useSearchPage';

const {
    currentWindowMock,
    eventHandlers,
    eventServiceMock,
    initNotificationPermissionMock,
    nativeMock,
    notifyMock,
    settingsStoreMock,
    useAlertMock,
} = vi.hoisted(() => {
    const handlers = new Map<string, (payload?: unknown) => unknown>();

    return {
        currentWindowMock: {
            label: 'main',
            isVisible: vi.fn(),
            isFocused: vi.fn(),
            isAlwaysOnTop: vi.fn(),
            setAlwaysOnTop: vi.fn(),
        },
        eventHandlers: handlers,
        eventServiceMock: {
            on: vi.fn(async (event: string, handler: (payload?: unknown) => unknown) => {
                handlers.set(event, handler);
                return () => {
                    handlers.delete(event);
                };
            }),
        },
        initNotificationPermissionMock: vi.fn(),
        notifyMock: vi.fn(),
        nativeMock: {
            runtime: {
                getRuntimeInfo: vi.fn(),
            },
            shortcut: {
                registerGlobalShortcut: vi.fn(),
            },
            window: {
                isSearchSurfaceVisible: vi.fn(),
                requestSearchSurfaceRefresh: vi.fn(),
                hideSearchWindow: vi.fn(),
                reconcileSearchWindowBlur: vi.fn(),
                setTrayStatusIndicator: vi.fn(),
                clearTrayStatusIndicator: vi.fn(),
                showSessionStatusReminderNotification: vi.fn(),
                clearSessionStatusReminderNotifications: vi.fn(),
                setSearchSurfaceHideOnAppBlur: vi.fn(),
            },
        },
        settingsStoreMock: {
            initialize: vi.fn(),
            globalShortcut: 'Alt+Space',
        },
        useAlertMock: vi.fn(),
    };
});

vi.mock('@tauri-apps/api/window', () => ({
    getCurrentWindow: () => currentWindowMock,
}));

vi.mock('@/app/api/search/events', async () => {
    const actual =
        await vi.importActual<typeof import('@/app/api/search/events')>('@/app/api/search/events');
    return {
        ...actual,
        eventService: eventServiceMock,
    };
});

vi.mock('@/app/api/windows/notifications', () => ({
    initNotificationPermission: initNotificationPermissionMock,
    notify: notifyMock,
}));

vi.mock('@composables/useAlert', () => ({
    useAlert: useAlertMock,
}));

vi.mock('@/stores/settings', () => ({
    useSettingsStore: () => settingsStoreMock,
}));

let startupFixture: ReturnType<typeof createStartupNoticeFixture>;
const mountComposable: typeof mountBaseComposable = (factory, configure) =>
    mountBaseComposable(factory, (app) => {
        startupFixture.provide(app);
        configure?.(app);
    });
beforeEach(() => {
    startupFixture = createStartupNoticeFixture();
});

async function flushLifecycle() {
    await flushPromises();
    await nextTick();
}

function createController() {
    return {
        focusSearchInput: vi.fn().mockResolvedValue(undefined),
        loadActiveModel: vi.fn().mockResolvedValue(undefined),
        invalidateModelDropdownData: vi.fn(),
        settleQuickSearchInteraction: vi.fn(),
    };
}

function createShownEvent(
    sequence: number,
    source: SearchSurfaceShownEvent['source'] = 'notification'
): SearchSurfaceShownEvent {
    return {
        source,
        sequence,
        rendererEpoch: 2,
        showEpoch: sequence,
        hostEpoch: sequence + 10,
        generation: sequence + 20,
    };
}

describe('useSearchPageController', () => {
    it('user sees the panel close and the search state cleared', () => {
        const quickSearchOpen = ref(true);
        const closeQuickSearchPanel = vi.fn(() => {
            quickSearchOpen.value = false;
        });
        const quickSearchPanel = ref({
            open: vi.fn(),
            close: closeQuickSearchPanel,
            moveSelection: vi.fn(),
            getHighlightedItem: vi.fn(() => null),
            openHighlightedItem: vi.fn().mockResolvedValue(undefined),
            triggerSearch: vi.fn(),
            goToPage: vi.fn(),
            goToNextPage: vi.fn(),
            goToPreviousPage: vi.fn(),
            openContextMenuForItem: vi.fn(),
            openContextMenuForHighlightedItem: vi.fn(),
            toggleViewMode: vi.fn(),
            collapseToDefault: vi.fn(),
            isContextMenuOpen: false,
            closeContextMenu: vi.fn(),
        });

        const controller = useSearchPageController({
            searchBar: ref(),
            quickSearchOpen,
            quickSearchPanel: quickSearchPanel as never,
            conversationPanel: ref(),
        });

        controller.closeQuickSearch();

        expect(closeQuickSearchPanel).toHaveBeenCalledTimes(1);
        expect(quickSearchOpen.value).toBe(false);
    });

    it('user still gets the panel closed when it has not been mounted yet', () => {
        const quickSearchOpen = ref(true);

        const controller = useSearchPageController({
            searchBar: ref(),
            quickSearchOpen,
            quickSearchPanel: ref(),
            conversationPanel: ref(),
        });

        controller.closeQuickSearch();

        expect(quickSearchOpen.value).toBe(false);
    });
});

function createStatusChangedPayload(
    kind: 'completed' | 'failed' | 'waiting_approval',
    overrides: Partial<{
        previousStatus: 'running' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled';
        body: string;
        title: string;
        approval: {
            callId: string;
            approveLabel: string;
            rejectLabel: string;
        } | null;
    }> = {}
) {
    const defaultTitle =
        kind === 'completed' ? '任务已完成' : kind === 'failed' ? '任务失败' : '等待批准';

    return {
        sessionId: 1,
        taskId: 'task-1',
        status: kind,
        previousStatus: overrides.previousStatus ?? 'running',
        reminder: {
            kind,
            title: overrides.title ?? defaultTitle,
            body: overrides.body ?? `${kind} body`,
            approval:
                overrides.approval !== undefined
                    ? overrides.approval
                    : kind === 'waiting_approval'
                      ? {
                            callId: 'call-1',
                            approveLabel: 'Approve',
                            rejectLabel: 'Reject',
                        }
                      : null,
        },
    };
}

describe('useSearchPageLifecycle', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers();
        eventHandlers.clear();

        nativeMock.window.isSearchSurfaceVisible.mockResolvedValue(true);
        nativeMock.window.requestSearchSurfaceRefresh.mockResolvedValue(true);
        currentWindowMock.isFocused.mockResolvedValue(false);
        currentWindowMock.isAlwaysOnTop.mockResolvedValue(false);
        currentWindowMock.setAlwaysOnTop.mockResolvedValue(undefined);

        nativeMock.shortcut.registerGlobalShortcut.mockResolvedValue(undefined);
        nativeMock.runtime.getRuntimeInfo.mockResolvedValue({ isE2eTestMode: false });
        nativeMock.window.hideSearchWindow.mockResolvedValue(undefined);
        nativeMock.window.reconcileSearchWindowBlur.mockResolvedValue(undefined);
        nativeMock.window.setTrayStatusIndicator.mockResolvedValue(undefined);
        nativeMock.window.clearTrayStatusIndicator.mockResolvedValue(undefined);
        nativeMock.window.showSessionStatusReminderNotification.mockResolvedValue(undefined);
        nativeMock.window.clearSessionStatusReminderNotifications.mockResolvedValue(undefined);
        nativeMock.window.setSearchSurfaceHideOnAppBlur.mockResolvedValue(undefined);

        settingsStoreMock.initialize.mockResolvedValue(undefined);
        settingsStoreMock.globalShortcut = 'Alt+Space';
        initNotificationPermissionMock.mockResolvedValue(undefined);
    });

    afterEach(() => {
        vi.runOnlyPendingTimers();
        vi.useRealTimers();
        document.body.innerHTML = '';
    });

    it('initializes the lifecycle and keeps the app-blur hide policy in sync', async () => {
        const controller = createController();
        const interactionContext = createSearchInteractionContext();
        const isDragging = ref(false);
        const isPinned = ref(false);
        const syncWindowPinState = vi.fn().mockResolvedValue(false);

        const mounted = await mountComposable(() =>
            useSearchPageLifecycle({
                controller: controller as never,
                viewReady: ref(true),
                isDragging,
                isPinned,
                interactionContext,
                syncWindowPinState,
                clearSession: vi.fn(),
            })
        );

        await flushLifecycle();
        expect(nativeMock.window.setSearchSurfaceHideOnAppBlur).toHaveBeenCalledWith(true);

        expect(settingsStoreMock.initialize).toHaveBeenCalledTimes(1);
        expect(nativeMock.shortcut.registerGlobalShortcut).toHaveBeenCalledWith('Alt+Space');
        expect(useAlertMock).toHaveBeenCalledTimes(1);
        expect(nativeMock.window.isSearchSurfaceVisible).toHaveBeenCalledTimes(1);
        expect(syncWindowPinState).toHaveBeenCalledTimes(1);

        isPinned.value = true;
        await nextTick();

        expect(nativeMock.window.setSearchSurfaceHideOnAppBlur).toHaveBeenLastCalledWith(false);

        mounted.unmount();
    });

    it('user given blur persistence disabled when lock is enabled then keeps the search surface visible after app blur', async () => {
        let hideOnAppBlur = true;
        let visible = true;
        nativeMock.window.setSearchSurfaceHideOnAppBlur.mockImplementation(async (shouldHide) => {
            hideOnAppBlur = shouldHide;
        });
        nativeMock.window.hideSearchWindow.mockImplementation(async () => {
            visible = false;
        });
        nativeMock.window.reconcileSearchWindowBlur.mockImplementation(async () => {
            if (hideOnAppBlur) visible = false;
        });

        const mounted = await mountComposable(() => {
            const pin = useSearchWindowPin();
            const lifecycle = useSearchPageLifecycle({
                controller: createController() as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: pin.isPinned,
                pinnedForPolicy: pin.pinnedForPolicy,
                keepVisibleOnBlurForPolicy: pin.keepVisibleOnBlurForPolicy,
                interactionContext: createSearchInteractionContext(),
                syncWindowPinState: pin.syncWindowPinState,
                requestSearchSurfaceBlurPolicy: pin.requestBlurPolicy,
                clearSession: vi.fn(),
            });
            return { ...pin, ...lifecycle };
        });
        onTestFinished(mounted.unmount);
        await flushLifecycle();
        await mounted.result.handleSearchSurfaceShown(createShownEvent(1));
        await flushLifecycle();

        expect(hideOnAppBlur).toBe(true);
        await mounted.result.setKeepVisibleOnBlur(true);
        await flushLifecycle();

        expect(mounted.result.keepVisibleOnBlur.value).toBe(true);
        expect(hideOnAppBlur).toBe(false);

        window.dispatchEvent(new Event('blur'));
        await vi.advanceTimersByTimeAsync(50);
        expect(visible).toBe(true);

        window.dispatchEvent(new Event('focus'));
        await mounted.result.setKeepVisibleOnBlur(false);
        await flushLifecycle();

        expect(hideOnAppBlur).toBe(true);
        window.dispatchEvent(new Event('blur'));
        await vi.advanceTimersByTimeAsync(50);
        expect(visible).toBe(false);
    });

    it('user given a pinned window when lock is enabled then keeps it visible after unpinning until the lock is released', async () => {
        let hideOnAppBlur = true;
        nativeMock.window.setSearchSurfaceHideOnAppBlur.mockImplementation(async (shouldHide) => {
            hideOnAppBlur = shouldHide;
        });

        const mounted = await mountComposable(() => {
            const pin = useSearchWindowPin();
            const lifecycle = useSearchPageLifecycle({
                controller: createController() as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: pin.isPinned,
                pinnedForPolicy: pin.pinnedForPolicy,
                keepVisibleOnBlurForPolicy: pin.keepVisibleOnBlurForPolicy,
                interactionContext: createSearchInteractionContext(),
                syncWindowPinState: pin.syncWindowPinState,
                requestSearchSurfaceBlurPolicy: pin.requestBlurPolicy,
                clearSession: vi.fn(),
            });
            return { ...pin, ...lifecycle };
        });
        onTestFinished(mounted.unmount);
        await flushLifecycle();

        await mounted.result.setKeepVisibleOnBlur(true);
        await mounted.result.setWindowPinned(true);
        await mounted.result.setWindowPinned(false);
        await flushLifecycle();

        expect(hideOnAppBlur).toBe(false);

        await mounted.result.setKeepVisibleOnBlur(false);
        await flushLifecycle();
        expect(hideOnAppBlur).toBe(true);
    });

    it('user given a failed blur policy write when enabling the lock then keeps the lock disabled', async () => {
        nativeMock.window.setSearchSurfaceHideOnAppBlur.mockRejectedValueOnce(
            new Error('policy write failed')
        );
        const mounted = await mountComposable(() => useSearchWindowPin());
        onTestFinished(mounted.unmount);

        await expect(mounted.result.setKeepVisibleOnBlur(true)).rejects.toThrow(
            'policy write failed'
        );
        expect(mounted.result.keepVisibleOnBlur.value).toBe(false);
        expect(mounted.result.keepVisibleOnBlurForPolicy.value).toBe(false);
    });

    it('user given a pending lock when interaction ends then keeps the pending keep-visible policy', async () => {
        let hideOnAppBlur = true;
        let policyStarted = false;
        let releasePolicy!: () => void;
        nativeMock.window.setSearchSurfaceHideOnAppBlur.mockImplementation(async (shouldHide) => {
            if (shouldHide === false && !policyStarted) {
                policyStarted = true;
                await new Promise<void>((resolve) => {
                    releasePolicy = resolve;
                });
            }
            hideOnAppBlur = shouldHide;
        });
        const isDragging = ref(false);
        const mounted = await mountComposable(() => {
            const pin = useSearchWindowPin({
                shouldHideOnAppBlur: (pinned) => !pinned && !isDragging.value,
            });
            const lifecycle = useSearchPageLifecycle({
                controller: createController() as never,
                viewReady: ref(true),
                isDragging,
                isPinned: pin.isPinned,
                pinnedForPolicy: pin.pinnedForPolicy,
                keepVisibleOnBlurForPolicy: pin.keepVisibleOnBlurForPolicy,
                interactionContext: createSearchInteractionContext(),
                syncWindowPinState: pin.syncWindowPinState,
                requestSearchSurfaceBlurPolicy: pin.requestBlurPolicy,
                clearSession: vi.fn(),
            });
            return { ...pin, ...lifecycle };
        });
        onTestFinished(() => {
            releasePolicy?.();
            mounted.unmount();
        });
        await flushLifecycle();

        const locking = mounted.result.setKeepVisibleOnBlur(true);
        while (!policyStarted) await Promise.resolve();
        isDragging.value = true;
        await nextTick();
        isDragging.value = false;
        await nextTick();
        releasePolicy();
        await expect(locking).resolves.toBe(true);
        await flushLifecycle();

        expect(mounted.result.keepVisibleOnBlur.value).toBe(true);
        expect(hideOnAppBlur).toBe(false);
    });

    it('user releases the lock after the window loses focus then hides the visible window immediately', async () => {
        let hideOnAppBlur = true;
        let visible = true;
        nativeMock.window.setSearchSurfaceHideOnAppBlur.mockImplementation(async (shouldHide) => {
            hideOnAppBlur = shouldHide;
        });
        nativeMock.window.reconcileSearchWindowBlur.mockImplementation(async () => {
            if (hideOnAppBlur) visible = false;
        });
        const mounted = await mountComposable(() => {
            const pin = useSearchWindowPin();
            const lifecycle = useSearchPageLifecycle({
                controller: createController() as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: pin.isPinned,
                pinnedForPolicy: pin.pinnedForPolicy,
                keepVisibleOnBlurForPolicy: pin.keepVisibleOnBlurForPolicy,
                interactionContext: createSearchInteractionContext(),
                syncWindowPinState: pin.syncWindowPinState,
                requestSearchSurfaceBlurPolicy: pin.requestBlurPolicy,
                clearSession: vi.fn(),
            });
            return { ...pin, ...lifecycle };
        });
        onTestFinished(mounted.unmount);
        await flushLifecycle();
        await mounted.result.handleSearchSurfaceShown(createShownEvent(1));
        await flushLifecycle();

        await mounted.result.setKeepVisibleOnBlur(true);
        expect(hideOnAppBlur).toBe(false);
        window.dispatchEvent(new Event('blur'));
        await vi.advanceTimersByTimeAsync(50);
        expect(visible).toBe(true);
        nativeMock.window.reconcileSearchWindowBlur.mockClear();

        await mounted.result.setKeepVisibleOnBlur(false);
        await flushLifecycle();

        expect(hideOnAppBlur).toBe(true);
        expect(nativeMock.window.reconcileSearchWindowBlur).toHaveBeenCalledTimes(1);
        expect(visible).toBe(false);
    });

    it('user refocuses while releasing the lock then skips the stale blur reconciliation', async () => {
        let hideOnAppBlur = false;
        let blockNextPolicy = false;
        let policyStarted = false;
        let releasePolicy!: () => void;
        nativeMock.window.setSearchSurfaceHideOnAppBlur.mockImplementation(async (shouldHide) => {
            if (blockNextPolicy) {
                blockNextPolicy = false;
                policyStarted = true;
                await new Promise<void>((resolve) => {
                    releasePolicy = resolve;
                });
            }
            hideOnAppBlur = shouldHide;
        });
        const mounted = await mountComposable(() => {
            const pin = useSearchWindowPin();
            const lifecycle = useSearchPageLifecycle({
                controller: createController() as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: pin.isPinned,
                pinnedForPolicy: pin.pinnedForPolicy,
                keepVisibleOnBlurForPolicy: pin.keepVisibleOnBlurForPolicy,
                interactionContext: createSearchInteractionContext(),
                syncWindowPinState: pin.syncWindowPinState,
                requestSearchSurfaceBlurPolicy: pin.requestBlurPolicy,
                clearSession: vi.fn(),
            });
            return { ...pin, ...lifecycle };
        });
        onTestFinished(mounted.unmount);
        await flushLifecycle();
        await mounted.result.handleSearchSurfaceShown(createShownEvent(1));
        await flushLifecycle();

        await mounted.result.setKeepVisibleOnBlur(true);
        window.dispatchEvent(new Event('blur'));
        await vi.advanceTimersByTimeAsync(50);
        nativeMock.window.reconcileSearchWindowBlur.mockClear();
        blockNextPolicy = true;
        const releasing = mounted.result.setKeepVisibleOnBlur(false);
        while (!policyStarted) await Promise.resolve();
        window.dispatchEvent(new Event('focus'));
        releasePolicy();
        await releasing;
        await flushLifecycle();

        expect(hideOnAppBlur).toBe(true);
        expect(nativeMock.window.reconcileSearchWindowBlur).not.toHaveBeenCalled();
    });

    it('user rapidly disables a pending lock before it commits then leaves keep visible off', async () => {
        let policyStarted = false;
        let releasePolicy!: () => void;
        const policyCalls: boolean[] = [];
        nativeMock.window.setSearchSurfaceHideOnAppBlur.mockImplementation(async (shouldHide) => {
            policyCalls.push(shouldHide);
            if (policyCalls.length === 1) {
                policyStarted = true;
                await new Promise<void>((resolve) => {
                    releasePolicy = resolve;
                });
            }
        });
        const mounted = await mountComposable(() => useSearchWindowPin());
        onTestFinished(() => {
            releasePolicy?.();
            mounted.unmount();
        });

        const enabling = mounted.result.setKeepVisibleOnBlur(true);
        while (!policyStarted) await Promise.resolve();
        expect(mounted.result.keepVisibleOnBlurForPolicy.value).toBe(true);

        const disabling = mounted.result.setKeepVisibleOnBlur(false);
        expect(mounted.result.keepVisibleOnBlurForPolicy.value).toBe(false);
        releasePolicy();

        await expect(enabling).resolves.toBe(false);
        await expect(disabling).resolves.toBe(false);
        expect(mounted.result.keepVisibleOnBlur.value).toBe(false);
        expect(mounted.result.keepVisibleOnBlurForPolicy.value).toBe(false);
        expect(policyCalls.at(-1)).toBe(true);
    });

    it('user supersedes a failing pending lock with a newer lock change then ignores the stale failure', async () => {
        let policyStarted = false;
        let rejectPolicy!: (error: Error) => void;
        const policyCalls: boolean[] = [];
        nativeMock.window.setSearchSurfaceHideOnAppBlur.mockImplementation(async (shouldHide) => {
            policyCalls.push(shouldHide);
            if (policyCalls.length === 1) {
                policyStarted = true;
                await new Promise<void>((_resolve, reject) => {
                    rejectPolicy = reject;
                });
            }
        });
        const mounted = await mountComposable(() => useSearchWindowPin());
        onTestFinished(mounted.unmount);

        const failing = mounted.result.setKeepVisibleOnBlur(true);
        while (!policyStarted) await Promise.resolve();
        const newer = mounted.result.setKeepVisibleOnBlur(false);

        rejectPolicy(new Error('policy write failed'));
        await expect(failing).resolves.toBe(false);
        await expect(newer).resolves.toBe(false);
        expect(mounted.result.keepVisibleOnBlur.value).toBe(false);
        expect(mounted.result.keepVisibleOnBlurForPolicy.value).toBe(false);
        expect(policyCalls.at(-1)).toBe(true);
    });

    it('user retries a failing lock while rollback is pending then ignores the superseded failure', async () => {
        let policyCallCount = 0;
        let rejectInitialWrite!: (error: Error) => void;
        let finishRollback!: () => void;
        nativeMock.window.setSearchSurfaceHideOnAppBlur.mockImplementation(async () => {
            policyCallCount += 1;
            if (policyCallCount === 1) {
                await new Promise<void>((_resolve, reject) => {
                    rejectInitialWrite = reject;
                });
            } else if (policyCallCount === 2) {
                await new Promise<void>((resolve) => {
                    finishRollback = resolve;
                });
            }
        });
        const mounted = await mountComposable(() => useSearchWindowPin());
        onTestFinished(mounted.unmount);

        const failing = mounted.result.setKeepVisibleOnBlur(true);
        while (!rejectInitialWrite) await Promise.resolve();
        rejectInitialWrite(new Error('policy write failed'));
        while (!finishRollback) await Promise.resolve();

        const retry = mounted.result.setKeepVisibleOnBlur(true);
        finishRollback();

        await expect(failing).resolves.toBe(true);
        await expect(retry).resolves.toBe(true);
        expect(mounted.result.keepVisibleOnBlur.value).toBe(true);
        expect(mounted.result.keepVisibleOnBlurForPolicy.value).toBe(true);
    });

    it('user keeps the window visible while pinned and restores blur-hide after unpinning despite stale readback', async () => {
        let hideOnAppBlur = true;
        let visible = true;
        nativeMock.window.setSearchSurfaceHideOnAppBlur.mockImplementation(async (shouldHide) => {
            hideOnAppBlur = shouldHide;
        });
        nativeMock.window.hideSearchWindow.mockImplementation(async () => {
            visible = false;
        });
        nativeMock.window.reconcileSearchWindowBlur.mockImplementation(async () => {
            if (hideOnAppBlur) visible = false;
        });
        const interactionContext = createSearchInteractionContext();
        const mounted = await mountComposable(() => {
            const pin = useSearchWindowPin();
            const lifecycle = useSearchPageLifecycle({
                controller: createController() as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: pin.isPinned,
                pinnedForPolicy: pin.pinnedForPolicy,
                interactionContext,
                syncWindowPinState: pin.syncWindowPinState,
                requestSearchSurfaceBlurPolicy: pin.requestBlurPolicy,
                clearSession: vi.fn(),
            });
            return { ...pin, ...lifecycle };
        });
        onTestFinished(mounted.unmount);
        await flushLifecycle();

        await mounted.result.toggleWindowPin();
        await mounted.result.handleSearchSurfaceShown(createShownEvent(1));
        await flushLifecycle();
        expect(mounted.result.isPinned.value).toBe(true);
        expect(interactionContext.state.isPinned).toBe(true);
        expect(hideOnAppBlur).toBe(false);

        window.dispatchEvent(new Event('blur'));
        await vi.advanceTimersByTimeAsync(50);
        expect(visible).toBe(true);

        window.dispatchEvent(new Event('focus'));
        await mounted.result.toggleWindowPin();
        await flushLifecycle();
        expect(mounted.result.isPinned.value).toBe(false);
        expect(hideOnAppBlur).toBe(true);

        window.dispatchEvent(new Event('blur'));
        await vi.advanceTimersByTimeAsync(50);
        expect(visible).toBe(false);
    });

    it('user keeps the pinned view visible when app blur follows the pin immediately', async () => {
        let hideOnAppBlur = true;
        let visible = true;
        let policyStarted = false;
        let releasePolicy!: () => void;
        let policyAtPinWrite: boolean | undefined;
        nativeMock.window.setSearchSurfaceHideOnAppBlur.mockImplementation(async (shouldHide) => {
            hideOnAppBlur = shouldHide;
        });
        nativeMock.window.hideSearchWindow.mockImplementation(async () => {
            visible = false;
        });
        nativeMock.window.reconcileSearchWindowBlur.mockImplementation(async () => {
            if (hideOnAppBlur) visible = false;
        });
        currentWindowMock.setAlwaysOnTop.mockImplementation(async () => {
            policyAtPinWrite = hideOnAppBlur;
        });

        const mounted = await mountComposable(() => {
            const pin = useSearchWindowPin();
            const lifecycle = useSearchPageLifecycle({
                controller: createController() as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: pin.isPinned,
                pinnedForPolicy: pin.pinnedForPolicy,
                interactionContext: createSearchInteractionContext(),
                syncWindowPinState: pin.syncWindowPinState,
                requestSearchSurfaceBlurPolicy: pin.requestBlurPolicy,
                clearSession: vi.fn(),
            });
            return { ...pin, ...lifecycle };
        });
        onTestFinished(mounted.unmount);
        await flushLifecycle();

        nativeMock.window.setSearchSurfaceHideOnAppBlur.mockImplementationOnce(
            async (shouldHide) => {
                policyStarted = true;
                await new Promise<void>((resolve) => {
                    releasePolicy = resolve;
                });
                hideOnAppBlur = shouldHide;
            }
        );
        const pinning = mounted.result.toggleWindowPin();
        for (let index = 0; index < 5; index += 1) await Promise.resolve();

        expect(policyStarted).toBe(true);
        expect(currentWindowMock.setAlwaysOnTop).not.toHaveBeenCalled();

        releasePolicy();
        await expect(pinning).resolves.toBe(true);
        expect(policyAtPinWrite).toBe(false);

        // Native focus loss and the renderer fallback both leave the view visible while pinned.
        await nativeMock.window.reconcileSearchWindowBlur();
        window.dispatchEvent(new Event('blur'));
        await vi.advanceTimersByTimeAsync(50);
        expect(visible).toBe(true);
    });

    it('user keeps a newly pinned view visible when interaction ends before the pin write completes', async () => {
        let hideOnAppBlur = true;
        let visible = true;
        let pinWriteStarted = false;
        let releasePin!: () => void;
        nativeMock.window.setSearchSurfaceHideOnAppBlur.mockImplementation(async (shouldHide) => {
            hideOnAppBlur = shouldHide;
        });
        nativeMock.window.reconcileSearchWindowBlur.mockImplementation(async () => {
            if (hideOnAppBlur) visible = false;
        });
        currentWindowMock.setAlwaysOnTop.mockImplementationOnce(async () => {
            pinWriteStarted = true;
            await new Promise<void>((resolve) => {
                releasePin = resolve;
            });
        });
        const isDragging = ref(false);
        const mounted = await mountComposable(() => {
            const pin = useSearchWindowPin({
                shouldHideOnAppBlur: (pinned) => !pinned && !isDragging.value,
            });
            const lifecycle = useSearchPageLifecycle({
                controller: createController() as never,
                viewReady: ref(true),
                isDragging,
                isPinned: pin.isPinned,
                pinnedForPolicy: pin.pinnedForPolicy,
                interactionContext: createSearchInteractionContext(),
                syncWindowPinState: pin.syncWindowPinState,
                requestSearchSurfaceBlurPolicy: pin.requestBlurPolicy,
                clearSession: vi.fn(),
            });
            return { ...pin, ...lifecycle };
        });
        onTestFinished(() => {
            releasePin?.();
            mounted.unmount();
        });
        await flushLifecycle();
        await mounted.result.handleSearchSurfaceShown(createShownEvent(1));
        await flushLifecycle();

        isDragging.value = true;
        await flushLifecycle();
        const pinning = mounted.result.toggleWindowPin();
        while (!pinWriteStarted) await Promise.resolve();

        isDragging.value = false;
        await flushLifecycle();
        expect(hideOnAppBlur).toBe(false);

        window.dispatchEvent(new Event('blur'));
        await vi.advanceTimersByTimeAsync(50);
        expect(visible).toBe(true);

        releasePin();
        await expect(pinning).resolves.toBe(true);
        await flushLifecycle();
        expect(hideOnAppBlur).toBe(false);
    });

    it('user keeps the repinned view visible when an unpin policy write would otherwise finish late', async () => {
        let hideOnAppBlur = true;
        let stalePolicyStarted = false;
        let releaseStalePolicy!: () => void;
        nativeMock.window.setSearchSurfaceHideOnAppBlur.mockImplementation(async (shouldHide) => {
            hideOnAppBlur = shouldHide;
        });
        const mounted = await mountComposable(() => {
            const pin = useSearchWindowPin();
            const lifecycle = useSearchPageLifecycle({
                controller: createController() as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: pin.isPinned,
                pinnedForPolicy: pin.pinnedForPolicy,
                interactionContext: createSearchInteractionContext(),
                syncWindowPinState: pin.syncWindowPinState,
                requestSearchSurfaceBlurPolicy: pin.requestBlurPolicy,
                clearSession: vi.fn(),
            });
            return { ...pin, ...lifecycle };
        });
        onTestFinished(() => {
            releaseStalePolicy?.();
            mounted.unmount();
        });
        await flushLifecycle();
        await mounted.result.setWindowPinned(true);
        await flushLifecycle();
        expect(hideOnAppBlur).toBe(false);

        let truePolicyWrites = 0;
        nativeMock.window.setSearchSurfaceHideOnAppBlur.mockImplementation(async (shouldHide) => {
            if (shouldHide) {
                truePolicyWrites += 1;
                if (truePolicyWrites > 1) {
                    stalePolicyStarted = true;
                    await new Promise<void>((resolve) => {
                        releaseStalePolicy = resolve;
                    });
                }
            }
            hideOnAppBlur = shouldHide;
        });

        await mounted.result.setWindowPinned(false);
        await flushLifecycle();
        await mounted.result.setWindowPinned(true);
        await flushLifecycle();

        if (stalePolicyStarted) {
            releaseStalePolicy();
            await flushLifecycle();
        }

        expect(hideOnAppBlur).toBe(false);
    });

    it('user closes the view during listener registration without leaving active subscriptions', async () => {
        let finishRegistration!: () => void;
        const registration = new Promise<void>((resolve) => {
            finishRegistration = resolve;
        });
        eventServiceMock.on.mockImplementationOnce(async (event, handler) => {
            await registration;
            eventHandlers.set(event, handler);
            return () => {
                eventHandlers.delete(event);
            };
        });
        const mounted = await mountComposable(() =>
            useSearchPageLifecycle({
                controller: createController() as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: ref(false),
                interactionContext: createSearchInteractionContext(),
                syncWindowPinState: vi.fn().mockResolvedValue(false),
                clearSession: vi.fn(),
            })
        );
        await flushLifecycle();
        mounted.unmount();
        finishRegistration();
        await flushLifecycle();

        expect(eventHandlers.size).toBe(0);
        expect(startupFixture.consumed).toBe(false);
    });

    it.each(['refocus', 'unmount'] as const)(
        'user keeps the current view when an obsolete blur check finishes after %s',
        async (action) => {
            let finishFocusCheck!: (focused: boolean) => void;
            currentWindowMock.isFocused.mockReturnValueOnce(
                new Promise<boolean>((resolve) => {
                    finishFocusCheck = resolve;
                })
            );
            const reconcileSearchOverlays = vi.fn().mockResolvedValue(undefined);
            const mounted = await mountComposable(() =>
                useSearchPageLifecycle({
                    controller: createController() as never,
                    viewReady: ref(true),
                    isDragging: ref(false),
                    isPinned: ref(false),
                    interactionContext: createSearchInteractionContext(),
                    syncWindowPinState: vi.fn().mockResolvedValue(false),
                    clearSession: vi.fn(),
                    reconcileSearchOverlays,
                })
            );
            await flushLifecycle();
            window.dispatchEvent(new Event('blur'));
            await vi.advanceTimersByTimeAsync(50);

            if (action === 'refocus') window.dispatchEvent(new Event('focus'));
            else mounted.unmount();
            finishFocusCheck(false);
            await flushLifecycle();
            if (action === 'refocus') mounted.unmount();

            expect(reconcileSearchOverlays).not.toHaveBeenCalled();
            expect(nativeMock.window.hideSearchWindow).not.toHaveBeenCalled();
        }
    );

    it.each(['refocus', 'shown', 'unmount', 'pin', 'drag'] as const)(
        'ignores a pending interaction-end hide after %s',
        async (action) => {
            const isDragging = ref(false);
            const isPinned = ref(false);
            const mounted = await mountComposable(() =>
                useSearchPageLifecycle({
                    controller: createController() as never,
                    viewReady: ref(true),
                    isDragging,
                    isPinned,
                    interactionContext: createSearchInteractionContext(),
                    syncWindowPinState: vi.fn().mockResolvedValue(false),
                    clearSession: vi.fn(),
                })
            );
            await flushLifecycle();
            isDragging.value = true;
            await flushLifecycle();
            window.dispatchEvent(new Event('blur'));
            let finishPolicy!: () => void;
            nativeMock.window.setSearchSurfaceHideOnAppBlur.mockReturnValueOnce(
                new Promise<void>((resolve) => {
                    finishPolicy = resolve;
                })
            );
            isDragging.value = false;
            await flushLifecycle();

            if (action === 'refocus') window.dispatchEvent(new Event('focus'));
            else if (action === 'shown')
                await mounted.result.handleSearchSurfaceShown(createShownEvent(1));
            else if (action === 'unmount') mounted.unmount();
            else if (action === 'pin') isPinned.value = true;
            else if (action === 'drag') isDragging.value = true;
            finishPolicy();
            await flushLifecycle();
            if (action !== 'unmount') mounted.unmount();

            expect(nativeMock.window.hideSearchWindow).not.toHaveBeenCalled();
        }
    );

    it('keeps app-blur hiding disabled during panel interaction and hides after Alt+Tab blur', async () => {
        const controller = createController();
        const interactionContext = createSearchInteractionContext();
        const isDragging = ref(false);

        const mounted = await mountComposable(() =>
            useSearchPageLifecycle({
                controller: controller as never,
                viewReady: ref(true),
                isDragging,
                isPinned: ref(false),
                interactionContext,
                syncWindowPinState: vi.fn().mockResolvedValue(false),
                clearSession: vi.fn(),
            })
        );

        await flushLifecycle();
        nativeMock.window.setSearchSurfaceHideOnAppBlur.mockClear();
        nativeMock.window.hideSearchWindow.mockClear();

        isDragging.value = true;
        await nextTick();
        expect(nativeMock.window.setSearchSurfaceHideOnAppBlur).toHaveBeenLastCalledWith(false);
        expect(nativeMock.window.hideSearchWindow).not.toHaveBeenCalled();

        window.dispatchEvent(new Event('blur'));
        expect(interactionContext.state.windowFocused).toBe(false);

        isDragging.value = false;
        await flushLifecycle();

        expect(nativeMock.window.setSearchSurfaceHideOnAppBlur).toHaveBeenLastCalledWith(true);
        expect(nativeMock.window.reconcileSearchWindowBlur).toHaveBeenCalledTimes(1);
        expect(nativeMock.window.hideSearchWindow).not.toHaveBeenCalled();

        mounted.unmount();
    });

    it('does not send status notifications while the search surface is visible', async () => {
        const controller = createController();
        const interactionContext = createSearchInteractionContext();

        const mounted = await mountComposable(() =>
            useSearchPageLifecycle({
                controller: controller as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: ref(false),
                interactionContext,
                syncWindowPinState: vi.fn().mockResolvedValue(false),
                clearSession: vi.fn(),
            })
        );

        await flushLifecycle();

        const statusHandler = eventHandlers.get(AppEvent.SESSION_TASK_STATUS_CHANGED);
        expect(statusHandler).toBeDefined();
        await statusHandler!(createStatusChangedPayload('completed'));
        await flushLifecycle();

        expect(nativeMock.window.showSessionStatusReminderNotification).not.toHaveBeenCalled();
        expect(nativeMock.window.setTrayStatusIndicator).not.toHaveBeenCalled();

        mounted.unmount();
    });

    it('sends status notifications when the search surface is visible but the app is unfocused', async () => {
        const controller = createController();
        const interactionContext = createSearchInteractionContext();

        const mounted = await mountComposable(() =>
            useSearchPageLifecycle({
                controller: controller as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: ref(true),
                interactionContext,
                syncWindowPinState: vi.fn().mockResolvedValue(false),
                clearSession: vi.fn(),
            })
        );

        await flushLifecycle();

        window.dispatchEvent(new Event('blur'));
        await flushLifecycle();

        const statusHandler = eventHandlers.get(AppEvent.SESSION_TASK_STATUS_CHANGED);
        expect(statusHandler).toBeDefined();
        await statusHandler!(
            createStatusChangedPayload('completed', {
                title: '任务已完成',
                body: 'done',
            })
        );
        await flushLifecycle();

        expect(nativeMock.window.showSessionStatusReminderNotification).toHaveBeenCalledWith({
            title: '任务已完成',
            body: 'done',
            sessionId: 1,
            taskId: 'task-1',
            kind: 'completed',
            approval: null,
            openLabel: '打开',
        });
        expect(nativeMock.window.setTrayStatusIndicator).toHaveBeenCalledWith('completed');

        mounted.unmount();
    });

    it('dismisses overlays without restoring focus when a pinned surface loses focus', async () => {
        const controller = createController();
        const interactionContext = createSearchInteractionContext();
        const reconcileSearchOverlays = vi.fn().mockResolvedValue(undefined);
        const documentHasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);

        const mounted = await mountComposable(() =>
            useSearchPageLifecycle({
                controller: controller as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: ref(true),
                interactionContext,
                syncWindowPinState: vi.fn().mockResolvedValue(true),
                clearSession: vi.fn(),
                reconcileSearchOverlays,
            })
        );

        await flushLifecycle();
        reconcileSearchOverlays.mockClear();

        window.dispatchEvent(new Event('blur'));
        vi.advanceTimersByTime(50);
        await flushLifecycle();

        expect(reconcileSearchOverlays).toHaveBeenCalledWith(false);
        expect(controller.focusSearchInput).not.toHaveBeenCalled();

        documentHasFocus.mockRestore();
        mounted.unmount();
    });

    it('keeps overlays open when native host resizing briefly blurs and refocuses the WebView', async () => {
        const controller = createController();
        const interactionContext = createSearchInteractionContext();
        const reconcileSearchOverlays = vi.fn().mockResolvedValue(undefined);
        const documentHasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);

        const mounted = await mountComposable(() =>
            useSearchPageLifecycle({
                controller: controller as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: ref(true),
                interactionContext,
                syncWindowPinState: vi.fn().mockResolvedValue(true),
                clearSession: vi.fn(),
                reconcileSearchOverlays,
            })
        );

        await flushLifecycle();
        reconcileSearchOverlays.mockClear();

        window.dispatchEvent(new Event('blur'));
        vi.advanceTimersByTime(10);
        window.dispatchEvent(new Event('focus'));
        vi.advanceTimersByTime(50);
        await flushLifecycle();

        expect(reconcileSearchOverlays).not.toHaveBeenCalled();

        documentHasFocus.mockRestore();
        mounted.unmount();
    });

    it('keeps overlays open when WebView blur leaves the native window focused', async () => {
        const controller = createController();
        const interactionContext = createSearchInteractionContext();
        const reconcileSearchOverlays = vi.fn().mockResolvedValue(undefined);
        const documentHasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
        currentWindowMock.isFocused.mockResolvedValue(true);

        const mounted = await mountComposable(() =>
            useSearchPageLifecycle({
                controller: controller as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: ref(true),
                interactionContext,
                syncWindowPinState: vi.fn().mockResolvedValue(true),
                clearSession: vi.fn(),
                reconcileSearchOverlays,
            })
        );

        await flushLifecycle();
        reconcileSearchOverlays.mockClear();

        window.dispatchEvent(new Event('blur'));
        vi.advanceTimersByTime(50);
        await flushLifecycle();

        expect(currentWindowMock.isFocused).toHaveBeenCalledTimes(1);
        expect(reconcileSearchOverlays).not.toHaveBeenCalled();

        documentHasFocus.mockRestore();
        mounted.unmount();
    });

    it('user sees the search surface hide once a blur deferred by surface animation settles', async () => {
        const controller = createController();
        const interactionContext = createSearchInteractionContext();
        const isSurfaceTransitioning = ref(true);
        const documentHasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);

        const mounted = await mountComposable(() =>
            useSearchPageLifecycle({
                controller: controller as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: ref(false),
                isSurfaceTransitioning,
                interactionContext,
                syncWindowPinState: vi.fn().mockResolvedValue(false),
                clearSession: vi.fn(),
            })
        );

        await flushLifecycle();
        nativeMock.window.reconcileSearchWindowBlur.mockClear();

        window.dispatchEvent(new Event('blur'));
        await vi.advanceTimersByTimeAsync(50);
        await flushLifecycle();

        expect(nativeMock.window.reconcileSearchWindowBlur).not.toHaveBeenCalled();

        isSurfaceTransitioning.value = false;
        await flushLifecycle();
        await vi.advanceTimersByTimeAsync(50);
        await flushLifecycle();

        expect(nativeMock.window.reconcileSearchWindowBlur).toHaveBeenCalledTimes(1);

        documentHasFocus.mockRestore();
        mounted.unmount();
    });

    it('sends background reminders through native notifications and tray status dots', async () => {
        const controller = createController();
        const interactionContext = createSearchInteractionContext();

        const mounted = await mountComposable(() =>
            useSearchPageLifecycle({
                controller: controller as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: ref(false),
                interactionContext,
                syncWindowPinState: vi.fn().mockResolvedValue(false),
                clearSession: vi.fn(),
            })
        );

        await flushLifecycle();
        const surfaceHiddenHandler = mounted.result.handleSearchSurfaceHidden;
        await surfaceHiddenHandler({
            sequence: 1,
            reason: 'manual-dismiss',
        });
        await flushLifecycle();

        const statusHandler = eventHandlers.get(AppEvent.SESSION_TASK_STATUS_CHANGED);
        expect(statusHandler).toBeDefined();
        await statusHandler!(
            createStatusChangedPayload('failed', {
                title: '任务失败',
                body: 'network error',
            })
        );
        await flushLifecycle();

        expect(nativeMock.window.showSessionStatusReminderNotification).toHaveBeenCalledWith({
            title: '任务失败',
            body: 'network error',
            sessionId: 1,
            taskId: 'task-1',
            kind: 'failed',
            approval: null,
            openLabel: '打开',
        });
        expect(nativeMock.window.setTrayStatusIndicator).toHaveBeenCalledWith('failed');

        mounted.unmount();
    });

    it('uses the approval reminder payload in background and clears reminders when shown again', async () => {
        const controller = createController();
        const interactionContext = createSearchInteractionContext();

        const mounted = await mountComposable(() =>
            useSearchPageLifecycle({
                controller: controller as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: ref(false),
                interactionContext,
                syncWindowPinState: vi.fn().mockResolvedValue(false),
                clearSession: vi.fn(),
            })
        );

        await flushLifecycle();
        const surfaceHiddenHandler = mounted.result.handleSearchSurfaceHidden;
        await surfaceHiddenHandler({
            sequence: 1,
            reason: 'manual-dismiss',
        });
        await flushLifecycle();

        const statusHandler = eventHandlers.get(AppEvent.SESSION_TASK_STATUS_CHANGED);
        expect(statusHandler).toBeDefined();
        await statusHandler!(
            createStatusChangedPayload('waiting_approval', {
                body: 'Need approval',
            })
        );
        await flushLifecycle();

        expect(nativeMock.window.showSessionStatusReminderNotification).toHaveBeenCalledWith({
            title: '等待批准',
            body: 'Need approval',
            sessionId: 1,
            taskId: 'task-1',
            kind: 'waiting_approval',
            approval: {
                callId: 'call-1',
                approveLabel: 'Approve',
                rejectLabel: 'Reject',
            },
        });
        expect(nativeMock.window.setTrayStatusIndicator).toHaveBeenCalledWith('waiting_approval');

        const surfaceShownHandler = mounted.result.handleSearchSurfaceShown;
        await surfaceShownHandler(createShownEvent(2));
        await flushLifecycle();

        expect(nativeMock.window.clearTrayStatusIndicator).toHaveBeenCalled();
        expect(nativeMock.window.clearSessionStatusReminderNotifications).toHaveBeenCalled();

        mounted.unmount();
    });

    it('adds an open action for waiting reminders that have no approval buttons', async () => {
        const controller = createController();
        const interactionContext = createSearchInteractionContext();

        const mounted = await mountComposable(() =>
            useSearchPageLifecycle({
                controller: controller as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: ref(false),
                interactionContext,
                syncWindowPinState: vi.fn().mockResolvedValue(false),
                clearSession: vi.fn(),
            })
        );

        await flushLifecycle();
        const surfaceHiddenHandler = mounted.result.handleSearchSurfaceHidden;
        await surfaceHiddenHandler({
            sequence: 1,
            reason: 'manual-dismiss',
        });
        await flushLifecycle();

        const statusHandler = eventHandlers.get(AppEvent.SESSION_TASK_STATUS_CHANGED);
        expect(statusHandler).toBeDefined();
        await statusHandler!(
            createStatusChangedPayload('waiting_approval', {
                title: 'Waiting for response',
                body: 'Pick the deployment target',
                approval: null,
            })
        );
        await flushLifecycle();

        expect(nativeMock.window.showSessionStatusReminderNotification).toHaveBeenCalledWith({
            title: 'Waiting for response',
            body: 'Pick the deployment target',
            sessionId: 1,
            taskId: 'task-1',
            kind: 'waiting_approval',
            approval: null,
            openLabel: '打开',
        });
        expect(nativeMock.window.setTrayStatusIndicator).toHaveBeenCalledWith('waiting_approval');

        mounted.unmount();
    });

    it('clears reminders and delegates notification actions to the page handler', async () => {
        const controller = createController();
        const interactionContext = createSearchInteractionContext();
        const handleSessionStatusReminderAction = vi.fn().mockResolvedValue(undefined);

        const mounted = await mountComposable(() =>
            useSearchPageLifecycle({
                controller: controller as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: ref(false),
                interactionContext,
                syncWindowPinState: vi.fn().mockResolvedValue(false),
                clearSession: vi.fn(),
                handleSessionStatusReminderAction,
            })
        );

        await flushLifecycle();

        const reminderActionHandler = eventHandlers.get(AppEvent.SESSION_STATUS_REMINDER_ACTION);
        expect(reminderActionHandler).toBeDefined();
        await reminderActionHandler!({
            sessionId: 1,
            taskId: 'task-1',
            kind: 'completed',
            action: 'reply',
            replyText: 'follow up',
        });
        await flushLifecycle();

        expect(nativeMock.window.clearTrayStatusIndicator).toHaveBeenCalled();
        expect(nativeMock.window.clearSessionStatusReminderNotifications).toHaveBeenCalled();
        expect(handleSessionStatusReminderAction).toHaveBeenCalledWith({
            sessionId: 1,
            taskId: 'task-1',
            kind: 'completed',
            action: 'reply',
            replyText: 'follow up',
        });

        mounted.unmount();
    });

    it('ignores stale surface shown events after a newer hidden event', async () => {
        const controller = createController();
        const interactionContext = createSearchInteractionContext();
        const clearSession = vi.fn().mockResolvedValue(undefined);
        const reconcileSearchOverlays = vi.fn().mockResolvedValue(undefined);
        const handleShortcutAutoPaste = vi.fn().mockResolvedValue(undefined);
        const syncWindowPinState = vi.fn().mockResolvedValue(false);
        const acceptedVisibility: boolean[] = [];

        const mounted = await mountComposable(() =>
            useSearchPageLifecycle({
                controller: controller as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: ref(false),
                interactionContext,
                syncWindowPinState,
                onSurfaceVisibilityChange: (visible) => {
                    acceptedVisibility.push(visible);
                },
                clearSession,
                reconcileSearchOverlays,
                handleShortcutAutoPaste,
            })
        );

        await flushLifecycle();

        const surfaceShownHandler = mounted.result.handleSearchSurfaceShown;
        const surfaceHiddenHandler = mounted.result.handleSearchSurfaceHidden;

        await surfaceShownHandler(createShownEvent(2, 'shortcut'));
        await flushLifecycle();
        await surfaceHiddenHandler({ sequence: 3, reason: 'manual-dismiss' });
        await flushLifecycle();

        expect(interactionContext.state.windowVisible).toBe(false);
        expect(acceptedVisibility).toEqual([true, false]);

        controller.focusSearchInput.mockClear();
        controller.loadActiveModel.mockClear();
        clearSession.mockClear();
        reconcileSearchOverlays.mockClear();
        handleShortcutAutoPaste.mockClear();
        syncWindowPinState.mockClear();

        await surfaceShownHandler(createShownEvent(2, 'shortcut'));
        await flushLifecycle();

        expect(interactionContext.state.windowVisible).toBe(false);
        expect(controller.focusSearchInput).not.toHaveBeenCalled();
        expect(controller.loadActiveModel).not.toHaveBeenCalled();
        expect(clearSession).not.toHaveBeenCalled();
        expect(reconcileSearchOverlays).not.toHaveBeenCalled();
        expect(handleShortcutAutoPaste).not.toHaveBeenCalled();
        expect(syncWindowPinState).not.toHaveBeenCalled();

        await surfaceShownHandler(createShownEvent(4));
        await surfaceHiddenHandler({ sequence: 3, reason: 'manual-dismiss' });
        expect(interactionContext.state.windowVisible).toBe(true);
        expect(acceptedVisibility).toEqual([true, false, true]);

        mounted.unmount();
    });

    it('cancels in-flight surface activation when a newer hidden event arrives', async () => {
        const controller = createController();
        const interactionContext = createSearchInteractionContext();
        const clearSession = vi.fn().mockResolvedValue(undefined);
        const handleShortcutAutoPaste = vi.fn().mockResolvedValue(undefined);
        const syncWindowPinState = vi.fn().mockResolvedValue(false);
        const remeasureSearchWindowHeight = vi.fn().mockResolvedValue(undefined);

        let resolveOverlayReconciliation!: () => void;
        const overlayReconciliationPending = new Promise<void>((resolve) => {
            resolveOverlayReconciliation = resolve;
        });
        const reconcileSearchOverlays = vi.fn(() => overlayReconciliationPending);

        const mounted = await mountComposable(() =>
            useSearchPageLifecycle({
                controller: controller as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: ref(false),
                interactionContext,
                syncWindowPinState,
                clearSession,
                reconcileSearchOverlays,
                remeasureSearchWindowHeight,
                handleShortcutAutoPaste,
            })
        );

        await flushLifecycle();
        controller.focusSearchInput.mockClear();
        controller.loadActiveModel.mockClear();
        syncWindowPinState.mockClear();
        remeasureSearchWindowHeight.mockClear();
        handleShortcutAutoPaste.mockClear();

        const shownPromise = mounted.result.handleSearchSurfaceShown(
            createShownEvent(1, 'shortcut')
        );
        await flushLifecycle();
        expect(reconcileSearchOverlays).toHaveBeenCalledTimes(1);

        await mounted.result.handleSearchSurfaceHidden({
            sequence: 2,
            reason: 'manual-dismiss',
        });
        resolveOverlayReconciliation();
        await shownPromise;
        await flushLifecycle();

        expect(interactionContext.state.windowVisible).toBe(false);
        expect(controller.focusSearchInput).not.toHaveBeenCalled();
        expect(controller.loadActiveModel).not.toHaveBeenCalled();
        expect(syncWindowPinState).not.toHaveBeenCalled();
        expect(remeasureSearchWindowHeight).not.toHaveBeenCalled();
        expect(handleShortcutAutoPaste).not.toHaveBeenCalled();
        expect(clearSession).not.toHaveBeenCalled();

        mounted.unmount();
    });

    it('cancels in-flight surface activation when the lifecycle unmounts', async () => {
        const controller = createController();
        const interactionContext = createSearchInteractionContext();
        const clearSession = vi.fn().mockResolvedValue(undefined);
        const handleShortcutAutoPaste = vi.fn().mockResolvedValue(undefined);
        const syncWindowPinState = vi.fn().mockResolvedValue(false);
        const remeasureSearchWindowHeight = vi.fn().mockResolvedValue(undefined);

        let resolveOverlayReconciliation!: () => void;
        const overlayReconciliationPending = new Promise<void>((resolve) => {
            resolveOverlayReconciliation = resolve;
        });
        const reconcileSearchOverlays = vi.fn(() => overlayReconciliationPending);

        const mounted = await mountComposable(() =>
            useSearchPageLifecycle({
                controller: controller as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: ref(false),
                interactionContext,
                syncWindowPinState,
                clearSession,
                reconcileSearchOverlays,
                remeasureSearchWindowHeight,
                handleShortcutAutoPaste,
            })
        );

        await flushLifecycle();
        controller.focusSearchInput.mockClear();
        controller.loadActiveModel.mockClear();
        syncWindowPinState.mockClear();
        remeasureSearchWindowHeight.mockClear();
        handleShortcutAutoPaste.mockClear();

        const shownPromise = mounted.result.handleSearchSurfaceShown(
            createShownEvent(1, 'shortcut')
        );
        await flushLifecycle();
        expect(reconcileSearchOverlays).toHaveBeenCalledTimes(1);

        mounted.unmount();
        resolveOverlayReconciliation();
        await shownPromise;
        await flushLifecycle();

        expect(controller.focusSearchInput).not.toHaveBeenCalled();
        expect(controller.loadActiveModel).not.toHaveBeenCalled();
        expect(syncWindowPinState).not.toHaveBeenCalled();
        expect(remeasureSearchWindowHeight).not.toHaveBeenCalled();
        expect(handleShortcutAutoPaste).not.toHaveBeenCalled();
        expect(clearSession).not.toHaveBeenCalled();
    });

    it('clears timed-out sessions when the search surface is reopened after manual dismiss', async () => {
        const controller = createController();
        const interactionContext = createSearchInteractionContext();
        const clearSession = vi.fn().mockResolvedValue(undefined);
        const reconcileSearchOverlays = vi.fn().mockResolvedValue(undefined);
        const handleShortcutAutoPaste = vi.fn().mockResolvedValue(undefined);
        const syncWindowPinState = vi.fn().mockResolvedValue(false);

        const mounted = await mountComposable(() =>
            useSearchPageLifecycle({
                controller: controller as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: ref(false),
                interactionContext,
                syncWindowPinState,
                clearSession,
                reconcileSearchOverlays,
                handleShortcutAutoPaste,
            })
        );

        await flushLifecycle();

        interactionContext.markWindowHidden({
            hideReason: 'manual-dismiss',
            hiddenAt: Date.now() - 5 * 60 * 1000 - 1,
        });

        await mounted.result.handleSearchSurfaceShown(createShownEvent(1, 'shortcut'));
        await flushLifecycle();

        expect(clearSession).toHaveBeenCalledTimes(1);
        expect(reconcileSearchOverlays).toHaveBeenCalledTimes(1);
        expect(controller.focusSearchInput).toHaveBeenCalledTimes(1);
        expect(controller.loadActiveModel).toHaveBeenCalledTimes(1);
        expect(syncWindowPinState).toHaveBeenCalledTimes(2);
        expect(handleShortcutAutoPaste).toHaveBeenCalledTimes(1);
        expect(interactionContext.state.lastHideReason).toBe('manual-dismiss');

        mounted.unmount();
    });

    it('user does not wait for a collapse animation when the expired session is dropped before the reveal', async () => {
        const controller = createController();
        const interactionContext = createSearchInteractionContext();
        const clearSession = vi.fn().mockResolvedValue(undefined);
        const syncWindowPinState = vi.fn().mockResolvedValue(false);

        const mounted = await mountComposable(() =>
            useSearchPageLifecycle({
                controller: controller as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: ref(false),
                interactionContext,
                syncWindowPinState,
                clearSession,
            })
        );

        await flushLifecycle();

        interactionContext.markWindowHidden({
            hideReason: 'app-blur-hide',
            hiddenAt: Date.now() - 5 * 60 * 1000 - 1,
        });

        await mounted.result.clearIdleSessionOnEntry(() => true, false);

        // The bounded idle clear asks the owner to re-check the approval.
        expect(clearSession).toHaveBeenCalledWith({ animate: false, revalidate: true });
        mounted.unmount();
    });

    it('user does not lose the idle clear when the preparation is superseded while the clear is running', async () => {
        const controller = createController();
        const interactionContext = createSearchInteractionContext();
        let finishClear!: () => void;
        const clearSession = vi.fn(
            () =>
                new Promise<void>((resolve) => {
                    finishClear = resolve;
                })
        );
        const syncWindowPinState = vi.fn().mockResolvedValue(false);

        const mounted = await mountComposable(() =>
            useSearchPageLifecycle({
                controller: controller as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: ref(false),
                interactionContext,
                syncWindowPinState,
                clearSession,
            })
        );

        await flushLifecycle();

        interactionContext.markWindowHidden({
            hideReason: 'app-blur-hide',
            hiddenAt: Date.now() - 5 * 60 * 1000 - 1,
        });

        // The first attempt starts the clear, then a newer preparation arrives
        // and invalidates it. The retry must not skip the clear because the
        // timeout was already consumed, and must not start a second one.
        const first = mounted.result.clearIdleSessionOnEntry(() => true, false);
        await flushLifecycle();
        let retrySettled = false;
        const retry = mounted.result
            .clearIdleSessionOnEntry(() => true, false)
            .then(() => {
                retrySettled = true;
            });
        await flushLifecycle();

        // The retry joins the clear that is already running, so it cannot settle
        // before that clear does.
        expect(retrySettled).toBe(false);
        expect(clearSession).toHaveBeenCalledTimes(1);
        finishClear();
        await Promise.all([first, retry]);

        expect(retrySettled).toBe(true);
        expect(clearSession).toHaveBeenCalledTimes(1);
        mounted.unmount();
    });

    it('user watches the usual collapse when the expired session is cleared after the reveal', async () => {
        const controller = createController();
        const interactionContext = createSearchInteractionContext();
        const clearSession = vi.fn().mockResolvedValue(undefined);
        const reconcileSearchOverlays = vi.fn().mockResolvedValue(undefined);
        const handleShortcutAutoPaste = vi.fn().mockResolvedValue(undefined);
        const syncWindowPinState = vi.fn().mockResolvedValue(false);

        const mounted = await mountComposable(() =>
            useSearchPageLifecycle({
                controller: controller as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: ref(false),
                interactionContext,
                syncWindowPinState,
                clearSession,
                reconcileSearchOverlays,
                handleShortcutAutoPaste,
            })
        );

        await flushLifecycle();

        interactionContext.markWindowHidden({
            hideReason: 'manual-dismiss',
            hiddenAt: Date.now() - 5 * 60 * 1000 - 1,
        });

        await mounted.result.handleSearchSurfaceShown(createShownEvent(1, 'shortcut'));
        await flushLifecycle();

        expect(clearSession).toHaveBeenCalledWith({ animate: true, revalidate: true });
        mounted.unmount();
    });

    it('suppresses timed-out session clearing when the page policy says auto-shrink is not yet allowed', async () => {
        const controller = createController();
        const interactionContext = createSearchInteractionContext();
        const clearSession = vi.fn().mockResolvedValue(undefined);
        const reconcileSearchOverlays = vi.fn().mockResolvedValue(undefined);
        const handleShortcutAutoPaste = vi.fn().mockResolvedValue(undefined);
        const syncWindowPinState = vi.fn().mockResolvedValue(false);

        const mounted = await mountComposable(() =>
            useSearchPageLifecycle({
                controller: controller as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: ref(false),
                interactionContext,
                syncWindowPinState,
                clearSession,
                shouldClearSessionAfterTimeout: () => false,
                reconcileSearchOverlays,
                handleShortcutAutoPaste,
            })
        );

        await flushLifecycle();

        interactionContext.markWindowHidden({
            hideReason: 'app-blur-hide',
            hiddenAt: Date.now() - 5 * 60 * 1000 - 1,
        });

        await mounted.result.handleSearchSurfaceShown(createShownEvent(1, 'shortcut'));
        await flushLifecycle();

        expect(clearSession).not.toHaveBeenCalled();
        expect(reconcileSearchOverlays).toHaveBeenCalledTimes(1);
        expect(controller.focusSearchInput).toHaveBeenCalledTimes(1);
        expect(controller.loadActiveModel).toHaveBeenCalledTimes(1);
        expect(syncWindowPinState).toHaveBeenCalledTimes(2);
        expect(handleShortcutAutoPaste).toHaveBeenCalledTimes(1);

        mounted.unmount();
    });

    it('remeasures the search window height when a hidden completed session is reopened', async () => {
        const controller = createController();
        const interactionContext = createSearchInteractionContext();
        const clearSession = vi.fn().mockResolvedValue(undefined);
        const reconcileSearchOverlays = vi.fn().mockResolvedValue(undefined);
        const handleShortcutAutoPaste = vi.fn().mockResolvedValue(undefined);
        const syncWindowPinState = vi.fn().mockResolvedValue(false);
        const remeasureSearchWindowHeight = vi.fn().mockResolvedValue(undefined);

        const mounted = await mountComposable(() =>
            useSearchPageLifecycle({
                controller: controller as never,
                viewReady: ref(true),
                isDragging: ref(false),
                isPinned: ref(false),
                interactionContext,
                syncWindowPinState,
                clearSession,
                shouldClearSessionAfterTimeout: () => false,
                reconcileSearchOverlays,
                handleShortcutAutoPaste,
                remeasureSearchWindowHeight,
            })
        );

        await flushLifecycle();

        const surfaceHiddenHandler = mounted.result.handleSearchSurfaceHidden;
        const statusHandler = eventHandlers.get(AppEvent.SESSION_TASK_STATUS_CHANGED);
        const surfaceShownHandler = mounted.result.handleSearchSurfaceShown;
        expect(statusHandler).toBeDefined();

        await surfaceHiddenHandler({
            sequence: 1,
            reason: 'app-blur-hide',
        });
        await flushLifecycle();
        await statusHandler!(createStatusChangedPayload('completed'));
        await flushLifecycle();

        remeasureSearchWindowHeight.mockClear();

        await surfaceShownHandler(createShownEvent(2));
        await flushLifecycle();

        expect(remeasureSearchWindowHeight).toHaveBeenCalledTimes(1);
        expect(reconcileSearchOverlays).toHaveBeenCalledTimes(1);
        expect(controller.focusSearchInput).toHaveBeenCalledTimes(1);
        expect(controller.loadActiveModel).toHaveBeenCalledTimes(1);

        mounted.unmount();
    });
});

beforeEach(() => {
    mockTauriCommand('get_runtime_info', () => nativeMock.runtime.getRuntimeInfo());
    mockTauriCommand('is_search_surface_visible', () => nativeMock.window.isSearchSurfaceVisible());
    mockTauriCommand('request_search_surface_refresh', () =>
        nativeMock.window.requestSearchSurfaceRefresh()
    );
    mockTauriCommand('register_global_shortcut', (payload) =>
        nativeMock.shortcut.registerGlobalShortcut((payload as { shortcut: string }).shortcut)
    );
    mockTauriCommand('hide_search_window', (payload) => {
        if ((payload as { ifUnfocused?: boolean } | undefined)?.ifUnfocused)
            return nativeMock.window.reconcileSearchWindowBlur?.();
        return nativeMock.window.hideSearchWindow();
    });
    mockTauriCommand('set_search_surface_hide_on_app_blur', (payload) =>
        nativeMock.window.setSearchSurfaceHideOnAppBlur(
            (payload as { shouldHide: boolean }).shouldHide
        )
    );
    mockTauriCommand('set_tray_status_indicator', (payload) =>
        nativeMock.window.setTrayStatusIndicator((payload as { status: unknown }).status)
    );
    mockTauriCommand('clear_tray_status_indicator', () =>
        nativeMock.window.clearTrayStatusIndicator()
    );
    mockTauriCommand('show_session_status_reminder_notification', (payload) =>
        nativeMock.window.showSessionStatusReminderNotification(
            (payload as { payload: unknown }).payload
        )
    );
    mockTauriCommand('clear_session_status_reminder_notifications', () =>
        nativeMock.window.clearSessionStatusReminderNotifications()
    );
});
