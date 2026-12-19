import { mountComposable } from '@tests/utils/composables';
import { createTestSearchHost, withTestSearch } from '@tests/utils/searchHost';
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';

import type { QuickSearchResult, QuickShortcutItem } from '@/platform/native';
import { useQuickSearchLogic } from '@/views/SearchView/components/QuickSearchPanel/composables/useQuickSearchLogic';

const {
    assetLoaderMock,
    clickStatsMock,
    contextMenuCloseHandler,
    contextMenuOpenMock,
    layoutMock,
    useContextMenuMock,
} = vi.hoisted(() => {
    const closeHandler = {
        current: null as null | (() => void),
    };
    const openMock = vi.fn();
    const closeMock = vi.fn();

    return {
        assetLoaderMock: {
            iconMap: { value: {} as Record<string, string> },
            imagePreviewMap: { value: {} as Record<string, string> },
            isImageItem: vi.fn(() => false),
            getItemHoverTitle: vi.fn((item: QuickShortcutItem) => item.path),
            handleScroll: vi.fn(),
            scheduleIconLoad: vi.fn(),
            scheduleImageLoad: vi.fn(),
            flushPendingLoads: vi.fn(),
            resetLoadingState: vi.fn(),
            pruneIconMaps: vi.fn(),
        },
        clickStatsMock: {
            prefetch: vi.fn(async () => undefined),
            rankResults: vi.fn(async (_query: string, items: QuickShortcutItem[]) => items),
            recordClick: vi.fn(),
        },
        layoutMock: {
            scrollStyle: { value: {} },
            gridStyle: { value: {} },
            gridColumns: { value: 3 },
            gridGap: { value: 8 },
            selectionMaxHeight: { value: 320 },
            moveSelection: vi.fn(),
            scrollHighlightedIntoView: vi.fn(),
            setVisibleRows: vi.fn(),
            syncLayout: vi.fn().mockResolvedValue(undefined),
            updateLayout: vi.fn(),
            resetLayoutState: vi.fn(),
        },
        contextMenuCloseHandler: closeHandler,
        contextMenuOpenMock: openMock,
        useContextMenuMock: vi.fn((_items: unknown, _onSelect: unknown, onClose?: () => void) => {
            closeHandler.current = onClose ?? null;
            return {
                open: openMock,
                close: closeMock,
            };
        }),
    };
});

vi.mock('@/views/SearchView/components/QuickSearchPanel/composables/useAssetLoader', () => ({
    useAssetLoader: vi.fn(() => assetLoaderMock),
}));

vi.mock('@/views/SearchView/components/QuickSearchPanel/composables/useLayout', () => ({
    COLLAPSED_VISIBLE_ROWS: 5,
    useLayout: vi.fn(() => layoutMock),
}));

vi.mock(
    '@/views/SearchView/components/QuickSearchPanel/composables/useQuickSearchClickStats',
    () => ({
        useQuickSearchClickStats: vi.fn(() => clickStatsMock),
    })
);

vi.mock('@composables/useContextMenu', () => ({
    useContextMenu: useContextMenuMock,
}));

function createShortcut(name: string, path = `D:/${name}.lnk`): QuickShortcutItem {
    return {
        name,
        path,
        source: 'desktop_user',
    };
}

function createSearchResult(
    shortcuts: QuickShortcutItem[] = [],
    files: QuickShortcutItem[] = [],
    overrides: Partial<QuickSearchResult> = {}
): QuickSearchResult {
    return {
        shortcuts,
        files,
        total_files: files.length,
        total_results: shortcuts.length + files.length,
        next_offset: files.length,
        ...overrides,
    };
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => {
        resolve = r;
    });

    return {
        promise,
        resolve,
    };
}

async function flushAsyncWork() {
    await flushPromises();
}

type Gate = ReturnType<typeof deferred<void>>;

/** Whether a round's own promise settled, which is not the same as its provider gate answering. */
function trackSettled(promise: Promise<unknown>) {
    const state = { settled: false };
    void promise.then(
        () => {
            state.settled = true;
        },
        () => {
            state.settled = true;
        }
    );
    return state;
}

/** One parked provider call, so a case proves which call a round is really waiting on. */
interface ParkedCall {
    provider: 'files' | 'knowledge' | 'suggestions';
    index: number;
    gate: Gate;
}

/** A file row, which the merged list interleaves with the replies. */
function createFileRow(name: string): QuickShortcutItem {
    return { name, path: `D:/docs/${name}.txt`, source: 'file' };
}

/** A saved reply as the knowledge boundary hands it back. */
function createKnowledgeRow(id: string) {
    return {
        id,
        title: `${id} reply`,
        openUrl: `https://linux.do/t/topic/${id}`,
        siteInstance: 'linux.do',
        savedAt: '2026-12-01T00:00:00.000Z',
    };
}

/** Each file entry the panel can reach, with its own recorded calls and parkable gate. */
function createRefreshHost(
    filePages: { rows: QuickShortcutItem[]; park?: boolean }[],
    knowledgePages: { ids: string[]; park?: boolean }[],
    suggestionPages: { rows: QuickShortcutItem[]; park?: boolean }[] = []
) {
    const calls = { files: [] as string[], knowledge: [] as string[], limits: [] as number[] };
    const parked: ParkedCall[] = [];
    function take(provider: ParkedCall['provider'], index: number, park?: boolean) {
        const gate = deferred<void>();
        if (park) parked.push({ provider, index, gate });
        else gate.resolve();
        return gate;
    }
    function entryAt<T>(entries: T[], taken: number) {
        return entries[Math.min(taken, entries.length - 1)];
    }
    const host = createTestSearchHost({
        openFile: async () => undefined,
        // A bare mention is served here, so the native shortcut search stays untouched.
        loadReferenceSuggestions: async (limit: number) => {
            const entry = entryAt(suggestionPages, calls.limits.length);
            calls.limits.push(limit);
            await take('suggestions', calls.limits.length - 1, entry?.park).promise;
            return entry?.rows ?? [];
        },
        files: {
            getStatus: async () => ({
                provider: 'everything',
                db_loaded: true,
                index_warmed: true,
                last_refresh_ms: null,
                last_error: null,
            }),
            prepareIndex: async () => undefined,
            async searchShortcuts(query: string) {
                const entry = entryAt(filePages, calls.files.length);
                calls.files.push(query);
                await take('files', calls.files.length - 1, entry?.park).promise;
                return createSearchResult([], entry?.rows ?? []);
            },
        },
        knowledge: {
            async search(query: string) {
                const entry = entryAt(knowledgePages, calls.knowledge.length);
                calls.knowledge.push(query);
                await take('knowledge', calls.knowledge.length - 1, entry?.park).promise;
                return (entry?.ids ?? []).map(createKnowledgeRow);
            },
        },
    });
    function release(index: number) {
        const call = parked[index];
        if (!call) throw new Error(`No parked search request at index ${index}`);
        call.gate.resolve();
    }

    return { api: host.api, calls, parked, release };
}

/** Mounts the real composable over a host, recording every open request the panel makes. */
async function mountRefreshLogic(
    host: ReturnType<typeof createRefreshHost>,
    input: {
        open?: boolean;
        enabled?: boolean;
        handoff?: boolean;
        referenceMode?: boolean;
        query?: string;
    } = {}
) {
    const open = ref(input.open ?? true);
    const enabled = ref(input.enabled ?? true);
    const handoff = ref(input.handoff ?? false);
    const referenceMode = ref(input.referenceMode ?? false);
    const searchQuery = ref(input.query ?? 'doc');
    const emitted: boolean[] = [];
    const mounted = await mountComposable(() =>
        useQuickSearchLogic(
            {
                open,
                searchQuery,
                enabled,
                handoff,
                referenceMode,
                compact: ref(true),
                emitOpenUpdate: (value) => {
                    emitted.push(value);
                    open.value = value;
                },
            },
            { search: host.api }
        )
    );
    return { mounted, open, enabled, handoff, searchQuery, emitted };
}

function rowLabels(result: ReturnType<typeof useQuickSearchLogic>) {
    return result.items.value.map((match) => match.result.label);
}

function highlightedLabel(result: ReturnType<typeof useQuickSearchLogic>) {
    return result.items.value[result.highlightedIndex.value]?.result.label ?? null;
}

/** The layout mock steps the highlight the way the real one does, so the pointer is exercisable. */
function wirePointerSelection(result: ReturnType<typeof useQuickSearchLogic>) {
    layoutMock.moveSelection.mockImplementation((direction: 'up' | 'down' | 'left' | 'right') => {
        const last = result.items.value.length - 1;
        if (last < 0) return false;
        const step = direction === 'down' || direction === 'right' ? 1 : -1;
        const next =
            result.highlightedIndex.value < 0
                ? 0
                : Math.min(last, Math.max(0, result.highlightedIndex.value + step));
        if (next === result.highlightedIndex.value) return false;
        result.highlightedIndex.value = next;
        return true;
    });
}

/** Runs the query the panel is showing through the same debounce the keyboard uses. */
async function searchNow(result: ReturnType<typeof useQuickSearchLogic>, query: string) {
    result.triggerSearch(query);
    await vi.advanceTimersByTimeAsync(80);
    await flushAsyncWork();
}

describe('useQuickSearchLogic', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers();
        contextMenuCloseHandler.current = null;
        clickStatsMock.rankResults.mockImplementation(async (_query, items) => items);
        delete (window as Window & { __TOUCHAI_E2E__?: unknown }).__TOUCHAI_E2E__;
    });

    afterEach(() => {
        vi.useRealTimers();
        delete (window as Window & { __TOUCHAI_E2E__?: unknown }).__TOUCHAI_E2E__;
        document.body.innerHTML = '';
    });

    it('user sees quick search results and their assets after the pending query completes', async () => {
        const pendingResults = deferred<QuickSearchResult>();
        const open = ref(false);
        const searchQuery = ref('');
        const quickSearchDeps = {
            quickSearch: {
                getStatus: vi.fn().mockResolvedValue({
                    provider: 'everything',
                    db_loaded: true,
                    index_warmed: true,
                    last_refresh_ms: null,
                    last_error: null,
                }),
                prepareIndex: vi.fn().mockResolvedValue(undefined),
                searchShortcuts: vi.fn().mockReturnValue(pendingResults.promise),
            },
            window: {
                hideSearchWindow: vi.fn().mockResolvedValue(undefined),
            },
            openPath: vi.fn().mockResolvedValue(undefined),
        };

        const mounted = await mountComposable(() =>
            useQuickSearchLogic(
                {
                    open,
                    searchQuery,
                    enabled: ref(true),
                    emitOpenUpdate: (value) => {
                        open.value = value;
                    },
                },
                withTestSearch(quickSearchDeps)
            )
        );

        searchQuery.value = 'touchai';
        mounted.result.triggerSearch('touchai');
        expect(open.value).toBe(false);
        await vi.advanceTimersByTimeAsync(80);
        await flushAsyncWork();

        expect(quickSearchDeps.quickSearch.searchShortcuts).toHaveBeenCalledWith('touchai', 60, 0);
        expect(open.value).toBe(false);
        pendingResults.resolve(createSearchResult([createShortcut('TouchAI')]));
        await flushAsyncWork();

        expect(open.value).toBe(true);
        expect(mounted.result.results.value).toEqual([createShortcut('TouchAI')]);
        expect(mounted.result.highlightedIndex.value).toBe(-1);
        expect(layoutMock.setVisibleRows).toHaveBeenCalledWith(5);
        expect(assetLoaderMock.scheduleIconLoad).toHaveBeenCalled();
        expect(assetLoaderMock.scheduleImageLoad).toHaveBeenCalled();

        mounted.unmount();
    });

    it('user given a bare @ gets selected recent suggestions without an empty native search', async () => {
        const file: QuickShortcutItem = {
            name: 'Plan.md',
            path: 'D:/Docs/Plan.md',
            source: 'file',
        };
        const loadReferenceSuggestions = vi.fn().mockResolvedValue([file]);
        const searchShortcuts = vi.fn();
        const open = ref(false);
        const mounted = await mountComposable(() =>
            useQuickSearchLogic(
                {
                    open,
                    searchQuery: ref(''),
                    enabled: ref(true),
                    referenceMode: ref(true),
                    compact: ref(true),
                    emitOpenUpdate: (value) => {
                        open.value = value;
                    },
                },
                withTestSearch({
                    quickSearch: {
                        getStatus: vi.fn().mockResolvedValue({
                            provider: 'everything',
                            db_loaded: true,
                            index_warmed: true,
                            last_refresh_ms: null,
                            last_error: null,
                        }),
                        prepareIndex: vi.fn().mockResolvedValue(undefined),
                        searchShortcuts,
                    },
                    window: {
                        hideSearchWindow: vi.fn().mockResolvedValue(undefined),
                    },
                    openPath: vi.fn().mockResolvedValue(undefined),
                    loadReferenceSuggestions,
                })
            )
        );

        await flushAsyncWork();

        expect(loadReferenceSuggestions).toHaveBeenCalledWith(12, expect.any(AbortSignal));
        expect(searchShortcuts).not.toHaveBeenCalled();
        expect(open.value).toBe(true);
        expect(mounted.result.results.value).toEqual([file]);
        expect(mounted.result.highlightedIndex.value).toBe(0);
        expect(mounted.result.getReferenceCandidate()).toEqual(file);

        mounted.unmount();
    });

    it('user typing a directory path gets its files through the directory command', async () => {
        const file = {
            name: 'Plan.md',
            path: 'D:/Docs/Plan.md',
            source: 'file' as const,
        };
        const listDirectory = vi.fn().mockResolvedValue(createSearchResult([], [file]));
        const searchShortcuts = vi.fn();
        const open = ref(false);
        const searchQuery = ref('');
        const mounted = await mountComposable(() =>
            useQuickSearchLogic(
                {
                    open,
                    searchQuery,
                    enabled: ref(true),
                    referenceMode: ref(true),
                    compact: ref(true),
                    emitOpenUpdate: (value) => {
                        open.value = value;
                    },
                },
                withTestSearch({
                    quickSearch: {
                        getStatus: vi.fn().mockResolvedValue({
                            provider: 'everything',
                            db_loaded: true,
                            index_warmed: true,
                            last_refresh_ms: null,
                            last_error: null,
                        }),
                        prepareIndex: vi.fn().mockResolvedValue(undefined),
                        searchShortcuts,
                        listDirectory,
                    },
                    window: {
                        hideSearchWindow: vi.fn().mockResolvedValue(undefined),
                    },
                    openPath: vi.fn().mockResolvedValue(undefined),
                })
            )
        );

        searchQuery.value = 'D:/Docs/';
        mounted.result.triggerSearch('D:/Docs/');
        await vi.advanceTimersByTimeAsync(80);
        await flushAsyncWork();

        expect(listDirectory).toHaveBeenCalledWith('D:/Docs/', 60, 0);
        expect(searchShortcuts).not.toHaveBeenCalled();
        expect(mounted.result.getReferenceCandidate()).toEqual(file);

        mounted.unmount();
    });

    it('user given a bare @ with no suggestions gets a completed empty panel', async () => {
        const open = ref(false);
        const mounted = await mountComposable(() =>
            useQuickSearchLogic(
                {
                    open,
                    searchQuery: ref(''),
                    enabled: ref(true),
                    referenceMode: ref(true),
                    compact: ref(true),
                    emitOpenUpdate: (value) => {
                        open.value = value;
                    },
                },
                withTestSearch({
                    quickSearch: {
                        getStatus: vi.fn().mockResolvedValue({
                            provider: 'everything',
                            db_loaded: true,
                            index_warmed: true,
                            last_refresh_ms: null,
                            last_error: null,
                        }),
                        prepareIndex: vi.fn().mockResolvedValue(undefined),
                        searchShortcuts: vi.fn(),
                    },
                    window: {
                        hideSearchWindow: vi.fn().mockResolvedValue(undefined),
                    },
                    openPath: vi.fn().mockResolvedValue(undefined),
                    loadReferenceSuggestions: vi.fn().mockResolvedValue([]),
                })
            )
        );

        await flushAsyncWork();

        expect(open.value).toBe(true);
        expect(mounted.result.results.value).toEqual([]);
        expect(mounted.result.searchState.value).toBe('ready');
        expect(mounted.result.highlightedIndex.value).toBe(-1);

        mounted.unmount();
    });

    it('user gets the later query results even when the earlier query answers last', async () => {
        const firstSearch = deferred<QuickSearchResult>();
        const secondSearch = deferred<QuickSearchResult>();
        const open = ref(false);
        const searchQuery = ref('');
        const quickSearchDeps = {
            quickSearch: {
                getStatus: vi.fn().mockResolvedValue({
                    provider: 'everything',
                    db_loaded: true,
                    index_warmed: true,
                    last_refresh_ms: null,
                    last_error: null,
                }),
                prepareIndex: vi.fn().mockResolvedValue(undefined),
                searchShortcuts: vi
                    .fn()
                    .mockImplementationOnce(() => firstSearch.promise)
                    .mockImplementationOnce(() => secondSearch.promise),
            },
            window: {
                hideSearchWindow: vi.fn().mockResolvedValue(undefined),
            },
            openPath: vi.fn().mockResolvedValue(undefined),
        };

        const mounted = await mountComposable(() =>
            useQuickSearchLogic(
                {
                    open,
                    searchQuery,
                    enabled: ref(true),
                    emitOpenUpdate: (value) => {
                        open.value = value;
                    },
                },
                withTestSearch(quickSearchDeps)
            )
        );

        searchQuery.value = 'first';
        mounted.result.triggerSearch('first');
        await vi.advanceTimersByTimeAsync(80);
        await flushAsyncWork();

        searchQuery.value = 'second';
        mounted.result.triggerSearch('second');
        await vi.advanceTimersByTimeAsync(80);
        await flushAsyncWork();

        firstSearch.resolve(createSearchResult([createShortcut('First Result')]));
        await flushAsyncWork();

        secondSearch.resolve(createSearchResult([createShortcut('Second Result')]));
        await flushAsyncWork();

        expect(quickSearchDeps.quickSearch.searchShortcuts).toHaveBeenNthCalledWith(
            1,
            'first',
            60,
            0
        );
        expect(quickSearchDeps.quickSearch.searchShortcuts).toHaveBeenNthCalledWith(
            2,
            'second',
            60,
            0
        );
        expect(mounted.result.results.value).toEqual([createShortcut('Second Result')]);
        expect(open.value).toBe(true);

        mounted.unmount();
    });

    it('user closes the launcher panel when a query completes without results', async () => {
        const open = ref(true);
        const searchQuery = ref('');
        const quickSearchDeps = {
            quickSearch: {
                getStatus: vi.fn().mockResolvedValue({
                    provider: 'everything',
                    db_loaded: true,
                    index_warmed: true,
                    last_refresh_ms: null,
                    last_error: null,
                }),
                prepareIndex: vi.fn().mockResolvedValue(undefined),
                searchShortcuts: vi.fn().mockResolvedValue(createSearchResult()),
            },
            window: {
                hideSearchWindow: vi.fn().mockResolvedValue(undefined),
            },
            openPath: vi.fn().mockResolvedValue(undefined),
        };

        const mounted = await mountComposable(() =>
            useQuickSearchLogic(
                {
                    open,
                    searchQuery,
                    enabled: ref(true),
                    emitOpenUpdate: (value) => {
                        open.value = value;
                    },
                },
                withTestSearch(quickSearchDeps)
            )
        );

        searchQuery.value = 'missing';
        mounted.result.triggerSearch('missing');
        await vi.advanceTimersByTimeAsync(80);
        await flushAsyncWork();

        expect(open.value).toBe(false);
        expect(mounted.result.results.value).toEqual([]);
        expect(mounted.result.searchState.value).toBe('ready');
        expect(assetLoaderMock.resetLoadingState).toHaveBeenCalled();

        mounted.unmount();
    });

    it('uses E2E fallback results when native quick search returns nothing', async () => {
        const open = ref(false);
        const searchQuery = ref('');
        const fallbackResult: QuickShortcutItem = {
            name: 'TouchAI E2E Smoke Result',
            path: 'C:/Windows/explorer.exe',
            source: 'file',
        };
        const quickSearchDeps = {
            quickSearch: {
                getStatus: vi.fn().mockResolvedValue({
                    provider: 'everything',
                    db_loaded: true,
                    index_warmed: true,
                    last_refresh_ms: null,
                    last_error: null,
                }),
                prepareIndex: vi.fn().mockResolvedValue(undefined),
                searchShortcuts: vi.fn().mockResolvedValue(createSearchResult()),
            },
            window: {
                hideSearchWindow: vi.fn().mockResolvedValue(undefined),
            },
            openPath: vi.fn().mockResolvedValue(undefined),
        };

        (
            window as Window & {
                __TOUCHAI_E2E__?: {
                    getQuickSearchFallbackResults?: (query: string) => QuickShortcutItem[];
                };
            }
        ).__TOUCHAI_E2E__ = {
            getQuickSearchFallbackResults: vi.fn((query: string) =>
                query === 'touchai' ? [fallbackResult] : []
            ),
        };

        const mounted = await mountComposable(() =>
            useQuickSearchLogic(
                {
                    open,
                    searchQuery,
                    enabled: ref(true),
                    emitOpenUpdate: (value) => {
                        open.value = value;
                    },
                },
                withTestSearch(quickSearchDeps)
            )
        );

        searchQuery.value = 'touchai';
        mounted.result.triggerSearch('touchai');
        await vi.advanceTimersByTimeAsync(80);
        await flushAsyncWork();

        expect(open.value).toBe(true);
        expect(mounted.result.results.value).toEqual([fallbackResult]);
        expect(mounted.result.totalResults.value).toBe(1);

        mounted.unmount();
    });

    it('records the click and opens the highlighted result through the desktop boundary', async () => {
        const result = createShortcut('TouchAI');
        const open = ref(false);
        const searchQuery = ref('');
        const quickSearchDeps = {
            quickSearch: {
                getStatus: vi.fn().mockResolvedValue({
                    provider: 'everything',
                    db_loaded: true,
                    index_warmed: true,
                    last_refresh_ms: null,
                    last_error: null,
                }),
                prepareIndex: vi.fn().mockResolvedValue(undefined),
                searchShortcuts: vi.fn().mockResolvedValue(createSearchResult([result])),
            },
            window: {
                hideSearchWindow: vi.fn().mockResolvedValue(undefined),
            },
            openPath: vi.fn().mockResolvedValue(undefined),
        };

        const mounted = await mountComposable(() =>
            useQuickSearchLogic(
                {
                    open,
                    searchQuery,
                    enabled: ref(true),
                    emitOpenUpdate: (value) => {
                        open.value = value;
                    },
                },
                withTestSearch(quickSearchDeps)
            )
        );

        searchQuery.value = 'touch';
        mounted.result.triggerSearch('touch');
        await vi.advanceTimersByTimeAsync(80);
        await flushAsyncWork();

        await mounted.result.handleItemClick(0);

        expect(clickStatsMock.recordClick).toHaveBeenCalledWith('touch', result.path);
        expect(quickSearchDeps.openPath).toHaveBeenCalledWith(result.path);

        mounted.unmount();
    });

    it('getNameSegments returns segments with match highlights', async () => {
        const open = ref(false);
        const searchQuery = ref('');
        const quickSearchDeps = {
            quickSearch: {
                getStatus: vi.fn().mockResolvedValue({
                    provider: 'everything',
                    db_loaded: true,
                    index_warmed: true,
                    last_refresh_ms: null,
                    last_error: null,
                }),
                prepareIndex: vi.fn().mockResolvedValue(undefined),
                searchShortcuts: vi
                    .fn()
                    .mockResolvedValue(createSearchResult([createShortcut('TouchAI')])),
            },
            window: {
                hideSearchWindow: vi.fn().mockResolvedValue(undefined),
            },
            openPath: vi.fn().mockResolvedValue(undefined),
        };

        const mounted = await mountComposable(() =>
            useQuickSearchLogic(
                {
                    open,
                    searchQuery,
                    enabled: ref(true),
                    emitOpenUpdate: (value) => {
                        open.value = value;
                    },
                },
                withTestSearch(quickSearchDeps)
            )
        );

        searchQuery.value = 'touch';
        mounted.result.triggerSearch('touch');
        await vi.advanceTimersByTimeAsync(80);
        await flushAsyncWork();

        const segments = mounted.result.getNameSegments('TouchAI');
        expect(segments.length).toBeGreaterThan(0);
        expect(segments.some((s) => s.matched)).toBe(true);

        mounted.unmount();
    });

    it('skips re-search when the same query already has results', async () => {
        const open = ref(false);
        const searchQuery = ref('');
        const quickSearchDeps = {
            quickSearch: {
                getStatus: vi.fn().mockResolvedValue({
                    provider: 'everything',
                    db_loaded: true,
                    index_warmed: true,
                    last_refresh_ms: null,
                    last_error: null,
                }),
                prepareIndex: vi.fn().mockResolvedValue(undefined),
                searchShortcuts: vi
                    .fn()
                    .mockResolvedValue(createSearchResult([createShortcut('TouchAI')])),
            },
            window: {
                hideSearchWindow: vi.fn().mockResolvedValue(undefined),
            },
            openPath: vi.fn().mockResolvedValue(undefined),
        };

        const mounted = await mountComposable(() =>
            useQuickSearchLogic(
                {
                    open,
                    searchQuery,
                    enabled: ref(true),
                    emitOpenUpdate: (value) => {
                        open.value = value;
                    },
                },
                withTestSearch(quickSearchDeps)
            )
        );

        searchQuery.value = 'touch';
        mounted.result.triggerSearch('touch');
        await vi.advanceTimersByTimeAsync(80);
        await flushAsyncWork();

        expect(quickSearchDeps.quickSearch.searchShortcuts).toHaveBeenCalledTimes(1);

        // Same query again should not trigger a new search.
        mounted.result.triggerSearch('touch');
        await vi.advanceTimersByTimeAsync(80);
        await flushAsyncWork();

        expect(quickSearchDeps.quickSearch.searchShortcuts).toHaveBeenCalledTimes(1);

        mounted.unmount();
    });

    it('collapseToDefault resets highlight and visible rows', async () => {
        const open = ref(false);
        const searchQuery = ref('');
        const quickSearchDeps = {
            quickSearch: {
                getStatus: vi.fn().mockResolvedValue({
                    provider: 'everything',
                    db_loaded: true,
                    index_warmed: true,
                    last_refresh_ms: null,
                    last_error: null,
                }),
                prepareIndex: vi.fn().mockResolvedValue(undefined),
                searchShortcuts: vi
                    .fn()
                    .mockResolvedValue(createSearchResult([createShortcut('TouchAI')])),
            },
            window: {
                hideSearchWindow: vi.fn().mockResolvedValue(undefined),
            },
            openPath: vi.fn().mockResolvedValue(undefined),
        };

        const mounted = await mountComposable(() =>
            useQuickSearchLogic(
                {
                    open,
                    searchQuery,
                    enabled: ref(true),
                    emitOpenUpdate: (value) => {
                        open.value = value;
                    },
                },
                withTestSearch(quickSearchDeps)
            )
        );

        searchQuery.value = 'touch';
        mounted.result.triggerSearch('touch');
        await vi.advanceTimersByTimeAsync(80);
        await flushAsyncWork();

        mounted.result.collapseToDefault();

        expect(mounted.result.highlightedIndex.value).toBe(-1);
        expect(layoutMock.setVisibleRows).toHaveBeenCalledWith(5);
        expect(layoutMock.updateLayout).toHaveBeenCalled();

        mounted.unmount();
    });

    it('loadMore appends new file results', async () => {
        const open = ref(false);
        const searchQuery = ref('');
        const quickSearchDeps = {
            quickSearch: {
                getStatus: vi.fn().mockResolvedValue({
                    provider: 'everything',
                    db_loaded: true,
                    index_warmed: true,
                    last_refresh_ms: null,
                    last_error: null,
                }),
                prepareIndex: vi.fn().mockResolvedValue(undefined),
                searchShortcuts: vi
                    .fn()
                    .mockResolvedValueOnce(
                        createSearchResult(
                            [createShortcut('App')],
                            [createShortcut('File1', 'D:/File1.txt')],
                            { total_results: 10 }
                        )
                    )
                    .mockResolvedValueOnce(
                        createSearchResult([], [createShortcut('File2', 'D:/File2.txt')], {
                            total_results: 10,
                        })
                    ),
            },
            window: {
                hideSearchWindow: vi.fn().mockResolvedValue(undefined),
            },
            openPath: vi.fn().mockResolvedValue(undefined),
        };

        const mounted = await mountComposable(() =>
            useQuickSearchLogic(
                {
                    open,
                    searchQuery,
                    enabled: ref(true),
                    emitOpenUpdate: (value) => {
                        open.value = value;
                    },
                },
                withTestSearch(quickSearchDeps)
            )
        );

        searchQuery.value = 'file';
        mounted.result.triggerSearch('file');
        await vi.advanceTimersByTimeAsync(80);
        await flushAsyncWork();

        expect(mounted.result.results.value.length).toBe(2);

        await mounted.result.loadMore();
        await flushAsyncWork();

        expect(mounted.result.results.value.length).toBe(3);
        expect(quickSearchDeps.quickSearch.searchShortcuts).toHaveBeenCalledTimes(2);

        mounted.unmount();
    });

    it('handleContextMenu sets highlight and opens context menu', async () => {
        const open = ref(false);
        const searchQuery = ref('');
        const quickSearchDeps = {
            quickSearch: {
                getStatus: vi.fn().mockResolvedValue({
                    provider: 'everything',
                    db_loaded: true,
                    index_warmed: true,
                    last_refresh_ms: null,
                    last_error: null,
                }),
                prepareIndex: vi.fn().mockResolvedValue(undefined),
                searchShortcuts: vi
                    .fn()
                    .mockResolvedValue(createSearchResult([createShortcut('App')])),
            },
            window: {
                hideSearchWindow: vi.fn().mockResolvedValue(undefined),
            },
            openPath: vi.fn().mockResolvedValue(undefined),
        };

        const mounted = await mountComposable(() =>
            useQuickSearchLogic(
                {
                    open,
                    searchQuery,
                    enabled: ref(true),
                    emitOpenUpdate: (value) => {
                        open.value = value;
                    },
                },
                withTestSearch(quickSearchDeps)
            )
        );

        searchQuery.value = 'app';
        mounted.result.triggerSearch('app');
        await vi.advanceTimersByTimeAsync(80);
        await flushAsyncWork();

        const event = new MouseEvent('contextmenu', {
            clientX: 100,
            clientY: 100,
            bubbles: true,
        });
        mounted.result.handleContextMenu(event, 0);

        expect(mounted.result.highlightedIndex.value).toBe(0);

        mounted.unmount();
    });

    it('resets context menu state when the shared menu closes itself', async () => {
        const open = ref(false);
        const searchQuery = ref('');
        const quickSearchDeps = {
            quickSearch: {
                getStatus: vi.fn().mockResolvedValue({
                    provider: 'everything',
                    db_loaded: true,
                    index_warmed: true,
                    last_refresh_ms: null,
                    last_error: null,
                }),
                prepareIndex: vi.fn().mockResolvedValue(undefined),
                searchShortcuts: vi
                    .fn()
                    .mockResolvedValue(createSearchResult([createShortcut('App')])),
            },
            window: {
                hideSearchWindow: vi.fn().mockResolvedValue(undefined),
            },
            openPath: vi.fn().mockResolvedValue(undefined),
        };

        const mounted = await mountComposable(() =>
            useQuickSearchLogic(
                {
                    open,
                    searchQuery,
                    enabled: ref(true),
                    emitOpenUpdate: (value) => {
                        open.value = value;
                    },
                },
                withTestSearch(quickSearchDeps)
            )
        );

        searchQuery.value = 'app';
        mounted.result.triggerSearch('app');
        await vi.advanceTimersByTimeAsync(80);
        await flushAsyncWork();

        mounted.result.handleContextMenu(
            new MouseEvent('contextmenu', {
                clientX: 100,
                clientY: 100,
                bubbles: true,
            }),
            0
        );

        expect(mounted.result.isContextMenuOpen.value).toBe(true);
        expect(contextMenuOpenMock).toHaveBeenCalled();

        contextMenuCloseHandler.current?.();

        expect(mounted.result.isContextMenuOpen.value).toBe(false);

        mounted.unmount();
    });

    it('open watcher triggers syncLayout on first open with no results', async () => {
        const open = ref(false);
        const searchQuery = ref('');
        const quickSearchDeps = {
            quickSearch: {
                getStatus: vi.fn().mockResolvedValue({
                    provider: 'everything',
                    db_loaded: true,
                    index_warmed: true,
                    last_refresh_ms: null,
                    last_error: null,
                }),
                prepareIndex: vi.fn().mockResolvedValue(undefined),
                searchShortcuts: vi.fn().mockResolvedValue(createSearchResult()),
            },
            window: {
                hideSearchWindow: vi.fn().mockResolvedValue(undefined),
            },
            openPath: vi.fn().mockResolvedValue(undefined),
        };

        const mounted = await mountComposable(() =>
            useQuickSearchLogic(
                {
                    open,
                    searchQuery,
                    enabled: ref(true),
                    emitOpenUpdate: (value) => {
                        open.value = value;
                    },
                },
                withTestSearch(quickSearchDeps)
            )
        );

        // Open with no results should call syncLayout.
        open.value = true;
        await flushAsyncWork();

        expect(layoutMock.syncLayout).toHaveBeenCalled();

        mounted.unmount();
    });

    it('close resets lastSearchedQuery and allows re-search', async () => {
        const open = ref(false);
        const searchQuery = ref('');
        const quickSearchDeps = {
            quickSearch: {
                getStatus: vi.fn().mockResolvedValue({
                    provider: 'everything',
                    db_loaded: true,
                    index_warmed: true,
                    last_refresh_ms: null,
                    last_error: null,
                }),
                prepareIndex: vi.fn().mockResolvedValue(undefined),
                searchShortcuts: vi
                    .fn()
                    .mockResolvedValue(createSearchResult([createShortcut('App')])),
            },
            window: {
                hideSearchWindow: vi.fn().mockResolvedValue(undefined),
            },
            openPath: vi.fn().mockResolvedValue(undefined),
        };

        const mounted = await mountComposable(() =>
            useQuickSearchLogic(
                {
                    open,
                    searchQuery,
                    enabled: ref(true),
                    emitOpenUpdate: (value) => {
                        open.value = value;
                    },
                },
                withTestSearch(quickSearchDeps)
            )
        );

        searchQuery.value = 'app';
        mounted.result.triggerSearch('app');
        await vi.advanceTimersByTimeAsync(80);
        await flushAsyncWork();

        expect(quickSearchDeps.quickSearch.searchShortcuts).toHaveBeenCalledTimes(1);

        // Close clears lastSearchedQuery.
        mounted.result.close();
        await flushAsyncWork();

        // Re-trigger same query should search again.
        open.value = false;
        await flushAsyncWork();
        open.value = true;
        searchQuery.value = 'app';
        mounted.result.triggerSearch('app');
        await vi.advanceTimersByTimeAsync(80);
        await flushAsyncWork();

        expect(quickSearchDeps.quickSearch.searchShortcuts).toHaveBeenCalledTimes(2);

        mounted.unmount();
    });

    it('user keeps results until the parent finishes a delayed close', async () => {
        const open = ref(false);
        const searchQuery = ref('app');
        const deps = {
            quickSearch: {
                getStatus: vi.fn().mockResolvedValue({}),
                prepareIndex: vi.fn().mockResolvedValue(undefined),
                searchShortcuts: vi
                    .fn()
                    .mockResolvedValue(createSearchResult([createShortcut('App')])),
            },
            window: { hideSearchWindow: vi.fn().mockResolvedValue(undefined) },
            openPath: vi.fn().mockResolvedValue(undefined),
        };
        const mounted = await mountComposable(() =>
            useQuickSearchLogic(
                {
                    open,
                    searchQuery,
                    enabled: ref(true),
                    emitOpenUpdate: (value) => {
                        if (value) open.value = true;
                    },
                },
                withTestSearch(deps)
            )
        );
        mounted.result.triggerSearch('app');
        await vi.advanceTimersByTimeAsync(80);
        await flushAsyncWork();
        mounted.result.close();
        await vi.advanceTimersByTimeAsync(1000);
        expect(mounted.result.results.value).toEqual([createShortcut('App')]);
        open.value = false;
        await flushAsyncWork();
        expect(mounted.result.results.value).toEqual([]);
        mounted.unmount();
    });

    // Each case parks a real provider call and releases it only after the user has moved on.
    it('user saves twice on the same query and only the newer round keeps the reply it was owed', async () => {
        const host = createRefreshHost(
            [
                { rows: [createFileRow('Alpha'), createFileRow('Beta')] },
                { rows: [createFileRow('Alpha'), createFileRow('Beta')], park: true },
                { rows: [createFileRow('Beta'), createFileRow('Alpha')] },
            ],
            [
                { ids: ['note-1', 'note-2'] },
                { ids: ['note-1', 'note-2'] },
                { ids: ['note-1', 'note-2'], park: true },
            ]
        );
        const { mounted, emitted } = await mountRefreshLogic(host);
        const result = mounted.result;
        wirePointerSelection(result);
        await searchNow(result, 'doc');
        expect(rowLabels(result)).toEqual(['Alpha', 'note-1 reply', 'Beta', 'note-2 reply']);

        const older = result.refreshResults();
        const olderDone = trackSettled(older);
        await flushAsyncWork();
        expect(host.parked.map((call) => call.provider)).toEqual(['files']);
        expect(olderDone.settled).toBe(false);

        result.moveSelection('down');
        result.moveSelection('down');
        result.moveSelection('down');
        expect(highlightedLabel(result)).toBe('note-2 reply');
        const newer = result.refreshResults();
        const newerDone = trackSettled(newer);
        await flushAsyncWork();
        // The rounds sit in different provider calls of one query, so neither is a query swap.
        expect(host.parked.map((call) => call.provider)).toEqual(['files', 'knowledge']);
        // The newer round settled the older one logically; both gates still hold their calls.
        expect(olderDone.settled).toBe(true);
        expect(newerDone.settled).toBe(false);
        expect(host.calls.files).toEqual(['doc', 'doc', 'doc']);
        expect(host.calls.knowledge).toEqual(['doc', 'doc', 'doc']);
        expect(rowLabels(result)).toEqual(['Beta', 'Alpha']);
        expect(highlightedLabel(result)).toBe('Beta');

        const emissions = emitted.length;
        host.release(0);
        await older;
        await flushAsyncWork();
        expect(emitted).toHaveLength(emissions);
        expect(rowLabels(result)).toEqual(['Beta', 'Alpha']);
        expect(highlightedLabel(result)).toBe('Beta');

        host.release(1);
        await Promise.all([older, newer]);
        await flushAsyncWork();
        // The older round settled first and left the newer one's reply where the user put it.
        expect(rowLabels(result)).toEqual(['Beta', 'note-1 reply', 'Alpha', 'note-2 reply']);
        expect(highlightedLabel(result)).toBe('note-2 reply');
        mounted.unmount();
    });

    it('the panel closes while both providers still owe the write and neither batch reopens it', async () => {
        const host = createRefreshHost(
            [{ rows: [createFileRow('Alpha')] }, { rows: [createFileRow('Beta')], park: true }],
            [{ ids: ['note-1'] }, { ids: ['note-2'], park: true }]
        );
        const { mounted, open, emitted } = await mountRefreshLogic(host);
        const result = mounted.result;
        await searchNow(result, 'doc');
        expect(rowLabels(result)).toEqual(['Alpha', 'note-1 reply']);
        const round = result.refreshResults();
        await flushAsyncWork();
        expect(host.parked.map((call) => call.provider)).toEqual(['files', 'knowledge']);

        open.value = false;
        await flushAsyncWork();
        const emissions = emitted.length;
        host.release(0);
        host.release(1);
        await round;
        await flushAsyncWork();
        // Both batches answer a write the user left, so neither paints nor asks to reopen.
        expect(emitted.slice(emissions)).not.toContain(true);
        expect(rowLabels(result)).toEqual([]);
        mounted.unmount();
    });

    it('a bare reference query closes over its owed write and gets neither a reopen nor old rows', async () => {
        const host = createRefreshHost(
            [],
            [{ ids: ['note-1'] }, { ids: ['note-2'], park: true }],
            [{ rows: [createFileRow('Alpha')] }, { rows: [createFileRow('Beta')], park: true }]
        );
        const { mounted, open, emitted } = await mountRefreshLogic(host, {
            referenceMode: true,
            query: '',
        });
        const result = mounted.result;
        await searchNow(result, '');
        expect(rowLabels(result)).toEqual(['Alpha', 'note-1 reply']);
        const round = result.refreshResults();
        await flushAsyncWork();
        // An empty query is legal only because reference mode is on, not because it is owed.
        expect(host.calls.limits).toHaveLength(2);
        // A bare mention is served by suggestions, so the native shortcut search stays silent.
        expect(host.calls.files).toEqual([]);
        expect(host.parked.map((call) => call.provider)).toEqual(['suggestions', 'knowledge']);

        open.value = false;
        await flushAsyncWork();
        const emissions = emitted.length;
        host.release(0);
        host.release(1);
        await round;
        await flushAsyncWork();
        expect(emitted.slice(emissions)).not.toContain(true);
        expect(rowLabels(result)).toEqual([]);
        mounted.unmount();
    });

    it.each(['close', 'disable', 'handoff'] as const)(
        'the surface leaves through %s during its owed write and the return asks for its own',
        async (leave) => {
            const host = createRefreshHost(
                [
                    { rows: [createFileRow('Alpha')] },
                    { rows: [createFileRow('Stale')], park: true },
                    { rows: [createFileRow('Fresh')], park: true },
                ],
                [
                    { ids: ['note-1'] },
                    { ids: ['note-2'], park: true },
                    { ids: ['note-3'], park: true },
                ]
            );
            const { mounted, open, enabled, handoff, emitted } = await mountRefreshLogic(host);
            const result = mounted.result;
            await searchNow(result, 'doc');
            expect(rowLabels(result)).toEqual(['Alpha', 'note-1 reply']);
            const older = result.refreshResults();
            const olderDone = trackSettled(older);
            await flushAsyncWork();
            expect(host.parked.map((call) => call.provider)).toEqual(['files', 'knowledge']);
            expect(olderDone.settled).toBe(false);

            if (leave === 'close') open.value = false;
            else if (leave === 'disable') enabled.value = false;
            else handoff.value = true;
            await flushAsyncWork();
            // Leaving ends the round even while both of its provider calls are still owed.
            expect(olderDone.settled).toBe(true);

            open.value = true;
            enabled.value = true;
            handoff.value = false;
            result.open();
            await flushAsyncWork();
            const returned = host.parked.slice(2);
            expect(new Set(returned.map((call) => call.provider))).toEqual(
                new Set(['files', 'knowledge'])
            );
            expect(result.searchState.value).toBe('loading');
            const emissions = emitted.length;

            host.release(0);
            host.release(1);
            await flushAsyncWork();
            // The retired round may neither paint its late rows nor end the return's own wait.
            expect(rowLabels(result)).not.toContain('Stale');
            expect(rowLabels(result)).not.toContain('note-2 reply');
            expect(result.searchState.value).toBe('loading');
            expect(emitted.slice(emissions)).not.toContain(true);

            for (const call of returned) call.gate.resolve();
            await flushAsyncWork();
            // The retired round cannot answer the return; only the return's own calls can.
            expect(rowLabels(result)).toEqual(['Fresh', 'note-3 reply']);
            expect(result.highlightedIndex.value).toBeGreaterThanOrEqual(0);
            mounted.unmount();
        }
    );

    it('a write receipt on a surface that is already gone invalidates without asking for the list', async () => {
        for (const referenceMode of [false, true]) {
            const filePages = [
                { rows: [createFileRow('Alpha')] },
                { rows: [createFileRow('Fresh')] },
            ];
            const host = createRefreshHost(
                filePages,
                [{ ids: ['note-1'] }, { ids: ['note-3'] }],
                filePages
            );
            const { mounted, open, emitted } = await mountRefreshLogic(host, {
                open: false,
                referenceMode,
                query: referenceMode ? '' : 'doc',
            });
            const result = mounted.result;
            await flushAsyncWork();
            // A reference panel opens itself on mount, so the case puts it back the way it was.
            open.value = false;
            await flushAsyncWork();
            // One query reaches the file lane through exactly one of its two entries.
            const fileLane = () => host.calls.files.length + host.calls.limits.length;
            const files = fileLane();
            const knowledge = host.calls.knowledge.length;
            const emissions = emitted.length;

            await result.refreshResults();
            await flushAsyncWork();
            expect(fileLane()).toBe(files);
            expect(host.calls.knowledge).toHaveLength(knowledge);
            expect(emitted.slice(emissions)).not.toContain(true);

            open.value = true;
            result.open();
            await flushAsyncWork();
            // The write still retired what the surface had, so the return has to re-query.
            expect(fileLane()).toBeGreaterThan(files);
            mounted.unmount();
        }
    });

    it('user clears the row during a write and the late batch may not pick one back', async () => {
        const host = createRefreshHost(
            [
                { rows: [createFileRow('Alpha'), createFileRow('Beta')] },
                { rows: [createFileRow('Beta')], park: true },
                { rows: [createFileRow('Gamma')] },
            ],
            [{ ids: [] }, { ids: [] }, { ids: [] }]
        );
        const { mounted, searchQuery } = await mountRefreshLogic(host);
        const result = mounted.result;
        await searchNow(result, 'doc');
        expect(result.highlightedIndex.value).toBe(0);

        const round = result.refreshResults();
        await flushAsyncWork();
        result.collapseToDefault();
        host.release(0);
        await round;
        await flushAsyncWork();
        // The row the user let go of stays gone even though the list now has a first row.
        expect(rowLabels(result)).toEqual(['Beta']);
        expect(result.highlightedIndex.value).toBe(-1);

        searchQuery.value = 'next';
        await searchNow(result, 'next');
        // A query the user typed is a new intent, so the first row is theirs again.
        expect(rowLabels(result)).toEqual(['Gamma']);
        expect(result.highlightedIndex.value).toBe(0);
        mounted.unmount();
    });

    it('user opens a file menu during a refresh and keeps that row when replies arrive', async () => {
        const host = createRefreshHost(
            [
                { rows: [createFileRow('Alpha'), createFileRow('Beta')] },
                { rows: [createFileRow('Alpha'), createFileRow('Beta')] },
            ],
            [{ ids: ['note-1'] }, { ids: ['note-1'], park: true }]
        );
        const { mounted } = await mountRefreshLogic(host);
        const result = mounted.result;
        const menu = new MouseEvent('contextmenu', { clientX: 10, clientY: 10, bubbles: true });
        await searchNow(result, 'doc');
        expect(rowLabels(result)).toEqual(['Alpha', 'note-1 reply', 'Beta']);
        expect(highlightedLabel(result)).toBe('Alpha');

        // A reply, a row past the list and a row with no element yet are all refused.
        expect(result.handleContextMenu(menu, 1)).toBe(false);
        expect(result.handleContextMenu(menu, 9)).toBe(false);
        expect(result.openContextMenuForItem(2)).toBe(false);
        expect(result.openContextMenuForHighlightedItem()).toBe(false);
        expect(contextMenuOpenMock).not.toHaveBeenCalled();
        expect(highlightedLabel(result)).toBe('Alpha');

        const round = result.refreshResults();
        await flushAsyncWork();
        expect(rowLabels(result)).toEqual(['Alpha', 'Beta']);
        expect(result.handleContextMenu(menu, 1)).toBe(true);
        expect(contextMenuOpenMock).toHaveBeenCalledTimes(1);
        expect(highlightedLabel(result)).toBe('Beta');

        host.release(0);
        await round;
        await flushAsyncWork();
        expect(rowLabels(result)).toEqual(['Alpha', 'note-1 reply', 'Beta']);
        // The write follows the row the menu took, not the row it started from.
        expect(highlightedLabel(result)).toBe('Beta');
        mounted.unmount();
    });

    it('a click on a file row during the owed write is the row the write follows', async () => {
        const host = createRefreshHost(
            [
                { rows: [createFileRow('Alpha'), createFileRow('Beta')] },
                { rows: [createFileRow('Alpha'), createFileRow('Beta')] },
            ],
            [{ ids: ['note-1'] }, { ids: ['note-1'], park: true }]
        );
        const { mounted } = await mountRefreshLogic(host);
        const result = mounted.result;
        await searchNow(result, 'doc');
        const round = result.refreshResults();
        await flushAsyncWork();
        expect(rowLabels(result)).toEqual(['Alpha', 'Beta']);

        await result.handleItemClick(5);
        expect(highlightedLabel(result)).toBe('Alpha');
        await result.handleItemClick(1);
        expect(highlightedLabel(result)).toBe('Beta');

        host.release(0);
        await round;
        await flushAsyncWork();
        expect(rowLabels(result)).toEqual(['Alpha', 'note-1 reply', 'Beta']);
        expect(highlightedLabel(result)).toBe('Beta');
        mounted.unmount();
    });

    it('user searches from a closed panel and gets the first file highlighted', async () => {
        const host = createRefreshHost(
            [{ rows: [createFileRow('Alpha'), createFileRow('Beta')] }],
            [{ ids: ['note-1'] }]
        );
        const { mounted, open } = await mountRefreshLogic(host, { open: false });
        expect(open.value).toBe(false);
        await searchNow(mounted.result, 'doc');
        expect(rowLabels(mounted.result)).toEqual(['Alpha', 'note-1 reply', 'Beta']);
        expect(open.value).toBe(true);
        expect(mounted.result.highlightedIndex.value).toBe(0);
        mounted.unmount();
    });

    it('user waits for files after replies arrive and the default highlight follows the first row', async () => {
        const host = createRefreshHost(
            [{ rows: [createFileRow('Alpha')], park: true }],
            [{ ids: ['note-1'] }]
        );
        const { mounted } = await mountRefreshLogic(host);
        await searchNow(mounted.result, 'doc');
        expect(highlightedLabel(mounted.result)).toBe('note-1 reply');
        host.release(0);
        await flushAsyncWork();
        expect(highlightedLabel(mounted.result)).toBe('Alpha');
        mounted.unmount();
    });

    it('user moves to a reply before files arrive and keeps that reply highlighted', async () => {
        const host = createRefreshHost(
            [{ rows: [createFileRow('Alpha')], park: true }],
            [{ ids: ['note-1', 'note-2'] }]
        );
        const { mounted } = await mountRefreshLogic(host);
        wirePointerSelection(mounted.result);
        await searchNow(mounted.result, 'doc');
        mounted.result.moveSelection('down');
        expect(highlightedLabel(mounted.result)).toBe('note-2 reply');
        host.release(0);
        await flushAsyncWork();
        expect(highlightedLabel(mounted.result)).toBe('note-2 reply');
        mounted.unmount();
    });

    it('user clears the highlight before files arrive and the next batch keeps it clear', async () => {
        const host = createRefreshHost(
            [{ rows: [createFileRow('Alpha')], park: true }],
            [{ ids: ['note-1'] }]
        );
        const { mounted } = await mountRefreshLogic(host);
        await searchNow(mounted.result, 'doc');
        expect(highlightedLabel(mounted.result)).toBe('note-1 reply');

        mounted.result.collapseToDefault();
        host.release(0);
        await flushAsyncWork();
        expect(rowLabels(mounted.result)).toEqual(['Alpha', 'note-1 reply']);
        expect(highlightedLabel(mounted.result)).toBeNull();
        mounted.unmount();
    });

    it('a bare reference query from a closed surface still opens the panel with its rows', async () => {
        const host = createRefreshHost(
            [{ rows: [createFileRow('Stale')] }],
            [{ ids: ['note-1'] }],
            [{ rows: [createFileRow('Alpha')] }]
        );
        const { mounted, open } = await mountRefreshLogic(host, {
            open: false,
            referenceMode: true,
            query: '',
        });
        await searchNow(mounted.result, '');
        expect(rowLabels(mounted.result)).toEqual(['Alpha', 'note-1 reply']);
        // A bare mention belongs to the recent list, so the native search is never asked.
        expect(host.calls.files).toEqual([]);
        expect(open.value).toBe(true);
        mounted.unmount();
    });
});
