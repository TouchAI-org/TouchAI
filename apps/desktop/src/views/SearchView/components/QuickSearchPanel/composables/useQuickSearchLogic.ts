import { type ContextMenuItem, useContextMenu } from '@composables/useContextMenu';
import { computed, nextTick, onMounted, onUnmounted, type Ref, ref, watch } from 'vue';

import { useProductAnalyticsApi } from '@/app/api/analytics/product';
import { type SearchInteraction } from '@/app/api/analytics/product';
import { log } from '@/app/api/diagnostics';
import type { QuickShortcutItem } from '@/app/api/search/queries';
import {
    fileSearchItem,
    type SearchActionOutcome,
    type SearchActivationContext,
    type SearchApi,
    type SearchMatch,
    type SearchSnapshot,
    useSearchApi,
} from '@/app/api/search/queries';
import { writeClipboardText } from '@/app/api/windows/clipboard';
import { t } from '@/i18n';
import { createPerfTrace } from '@/utils/perfTrace';
import { buildMatchTokens, type NameSegment, splitNameByTokens } from '@/utils/searchHighlight';

import { useAssetLoader } from './useAssetLoader';
import { COLLAPSED_VISIBLE_ROWS, useLayout } from './useLayout';
import { useQuickSearchClickStats } from './useQuickSearchClickStats';

const PAGE_SIZE = 60;
const DEBOUNCE_MS = 80;

function createContextMenuItems(): ContextMenuItem[] {
    return [
        {
            key: 'open-folder',
            label: t('quickSearch.contextMenu.openContainingFolder'),
            icon: 'folder-open',
        },
        {
            key: 'copy-path',
            label: t('quickSearch.contextMenu.copyPath'),
            icon: 'copy',
        },
    ];
}

interface UseQuickSearchFlowOptions {
    onActionOutcome?: (outcome: SearchActionOutcome) => void;
    searchQuery: Ref<string>;
    enabled: Ref<boolean>;
    referenceMode?: Readonly<Ref<boolean>>;
    autoSelectFirst?: Readonly<Ref<boolean>>;
    showEmptyResults?: Readonly<Ref<boolean>>;
    emitOpenUpdate: (value: boolean) => void;
    isOpen: Ref<boolean>;
    handoff?: Readonly<Ref<boolean>>;
    results: Ref<SearchMatch[]>;
    getActivationContext?: () => Partial<
        Omit<SearchActivationContext, 'query' | 'epoch' | 'intent' | 'signal'>
    >;
    highlightedIndex: Ref<number>;
    itemRefs: Ref<HTMLElement[]>;
    requestId: Ref<number>;
    searchInFlight: Ref<boolean>;
    pendingQuery: Ref<string | null>;
    currentPage: Ref<number>;
    totalFiles: Ref<number>;
    totalResults: Ref<number>;
    nextOffset: Ref<number>;
    resetResultState: () => void;
    setVisibleRows: (rows: number) => void;
    syncLayout: () => Promise<void>;
    scheduleIconLoad: (reqId?: number, immediate?: boolean) => void;
    scheduleImageLoad: (reqId?: number, immediate?: boolean) => void;
    flushPendingLoads: () => void;
    resetLoadingState: () => void;
    pruneIconMaps: (force?: boolean) => void;
}

export interface UseQuickSearchDeps {
    search?: SearchApi;
}

type E2EQuickSearchBridge = Window & {
    __TOUCHAI_E2E__?: {
        getQuickSearchFallbackResults?: (query: string) => QuickShortcutItem[] | null | undefined;
    };
};

function resolveE2eQuickSearchFallbackResults(query: string): QuickShortcutItem[] {
    const bridgeWindow = window as E2EQuickSearchBridge;
    const fallbackResults = bridgeWindow.__TOUCHAI_E2E__?.getQuickSearchFallbackResults?.(query);

    if (!Array.isArray(fallbackResults)) {
        return [];
    }

    return fallbackResults.filter(
        (item): item is QuickShortcutItem =>
            Boolean(item?.name) && Boolean(item?.path) && Boolean(item?.source)
    );
}

interface UseQuickSearchLogicOptions {
    onActionOutcome?: UseQuickSearchFlowOptions['onActionOutcome'];
    open: Ref<boolean>;
    searchQuery: Ref<string>;
    enabled: Ref<boolean>;
    referenceMode?: Readonly<Ref<boolean>>;
    emitOpenUpdate: (value: boolean) => void;
    handoff?: Readonly<Ref<boolean>>;
    compact?: Readonly<Ref<boolean>>;
    maxHeight?: Readonly<Ref<number | undefined>>;
    getActivationContext?: UseQuickSearchFlowOptions['getActivationContext'];
}

/**
 * 快速搜索流程编排。
 * 负责索引准备、查询调度、防抖串行、结果高亮与快捷项打开。
 *
 * @param options 搜索流程依赖项与回调。
 * @param deps 可注入依赖，默认使用 native 与 opener 实现。
 * @returns 搜索生命周期、结果高亮与打开行为方法集合。
 */
function useQuickSearchFlow(options: UseQuickSearchFlowOptions, deps: UseQuickSearchDeps = {}) {
    const {
        beginSearchInteraction,
        finishSearchInteraction,
        runResultAction,
        selectSearchResult,
        settleSearchInteraction,
        trackSearchFeatureExposed,
    } = useProductAnalyticsApi();
    const {
        searchQuery,
        enabled,
        emitOpenUpdate,
        results,
        highlightedIndex,
        itemRefs,
        requestId,
        searchInFlight,
        pendingQuery,
        currentPage,
        totalFiles,
        totalResults,
        nextOffset,
        resetResultState,
        setVisibleRows,
        syncLayout,
        scheduleIconLoad,
        scheduleImageLoad,
        flushPendingLoads,
        resetLoadingState,
        pruneIconMaps,
    } = options;

    // 1. 搜索流程状态
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let lastSearchedQuery = '';
    const searchState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
    const clickStats = useQuickSearchClickStats();
    const searchApi = deps.search ?? useSearchApi();
    const session = searchApi.openFileSession({
        rank: (query, items) =>
            items.length ? clickStats.rankResults(query, items) : Promise.resolve(items),
        fallback: resolveE2eQuickSearchFallbackResults,
        recordClick: clickStats.recordClick,
    });
    let visibleEpoch = -1;
    // A mutation refresh reuses the query, so the row the user is on has to outlive the new epoch.
    let refreshKey: string | null = null;
    // Clearing the carried row is the user's choice, so it cannot also drop the round's protection.
    let refreshCleared = false;
    // Every refresh round owns its carry, so an older one finishing cannot free a newer one.
    let refreshRound = 0;
    let refreshActive: number | null = null;
    const unsubscribe = session.subscribe(applySnapshot);

    /** The surface a mutation refresh may still paint and reopen. */
    function roundVisible() {
        return enabled.value && !options.handoff?.value && options.isOpen.value;
    }

    /** A mutation round is spent: no carried row, no cleared-row veto, no claim on the surface. */
    function retireRefreshRound() {
        refreshActive = null;
        refreshKey = null;
        refreshCleared = false;
    }

    function applySnapshot(snapshot: SearchSnapshot) {
        if (
            !enabled.value ||
            options.handoff?.value ||
            snapshot.query !== searchQuery.value.trim() ||
            (!snapshot.query && !options.referenceMode?.value)
        )
            return;
        // The cleared session between a mutation and its re-query is not a result set.
        if (refreshActive !== null && !snapshot.providers.length) return;
        // A batch answering a write the user left cannot paint, least of all reopen.
        if (refreshActive !== null && !roundVisible()) {
            session.cancel();
            retireRefreshRound();
            return;
        }
        const newQuery = snapshot.epoch !== visibleEpoch;
        // Retain the previous painted rows while a new query is pending. Their
        // provenance is already invalid, so neither pointer nor keyboard can use them.
        if (newQuery && snapshot.loading && !snapshot.items.length) {
            searchState.value = 'loading';
            return;
        }
        const previousKey = results.value[highlightedIndex.value]?.key;
        results.value = [...snapshot.items];
        totalResults.value = snapshot.providers.reduce((sum, provider) => sum + provider.total, 0);
        totalFiles.value = snapshot.providers.reduce(
            (sum, provider) => sum + (provider.totals?.file ?? 0),
            0
        );
        nextOffset.value = Number(
            snapshot.providers.find((provider) => provider.providerId === 'files')?.nextCursor ?? 0
        );
        searchState.value = snapshot.loading
            ? 'loading'
            : snapshot.providers.some((provider) => provider.error) && !snapshot.items.length
              ? 'error'
              : 'ready';
        if (newQuery) {
            visibleEpoch = snapshot.epoch;
            currentPage.value = 0;
            resetLoadingState();
            itemRefs.value = [];
            setVisibleRows(COLLAPSED_VISIBLE_ROWS);
        }
        // The round keeps its row while a later batch of the same write is still answering.
        const carried =
            refreshKey === null ? -1 : results.value.findIndex((match) => match.key === refreshKey);
        if (carried >= 0 || !snapshot.loading) refreshKey = null;
        const retained =
            previousKey === undefined
                ? -1
                : results.value.findIndex((match) => match.key === previousKey);
        let nextHighlight = carried;
        if (nextHighlight < 0 && !newQuery) nextHighlight = retained;
        // Once the user cleared the row, a late batch may not invent one.
        if (
            nextHighlight < 0 &&
            !(refreshActive !== null && refreshCleared) &&
            options.autoSelectFirst?.value &&
            results.value.length
        ) {
            nextHighlight = 0;
        }
        highlightedIndex.value = nextHighlight;
        lastSearchedQuery = snapshot.query;
        if (!results.value.length && !snapshot.loading) {
            settleSearchInteractionSession(0);
            emitOpenUpdate(searchState.value === 'ready' && !!options.showEmptyResults?.value);
            void syncLayout();
            return;
        }
        if (results.value.length) {
            emitOpenUpdate(true);
            reportQuickSearchExposure();
            void syncLayout().then(() => {
                scheduleIconLoad(requestId.value, false);
                scheduleImageLoad(requestId.value, false);
            });
        }
    }

    // One quick-search interaction settles once, on selection, close or blur,
    // using the final stable results rather than any intermediate query.
    let interactionReady: Promise<SearchInteraction> | null = null;
    let panelSessionActive = false;
    let exposureReported = false;

    function beginSearchInteractionSession() {
        // One native interaction spans the whole open panel. Triggering another
        // query while the panel is open must reuse it instead of abandoning the
        // previous handle on every keystroke.
        if (panelSessionActive) {
            return;
        }
        panelSessionActive = true;
        interactionReady = beginSearchInteraction('quick');
        exposureReported = false;
    }

    function reportQuickSearchExposure() {
        if (exposureReported) {
            return;
        }
        exposureReported = true;
        const ready = interactionReady;
        if (!ready) return;
        void ready
            .then((interaction) => trackSearchFeatureExposed(interaction, 'quick_search'))
            .catch(() => {});
    }

    function settleSearchInteractionSession(resultCount = results.value.length) {
        panelSessionActive = false;
        const ready = interactionReady;
        interactionReady = null;
        if (!ready) return;
        void ready
            .then(async (interaction) => {
                await settleSearchInteraction(interaction, {
                    hasResults: resultCount > 0,
                    resultCount,
                });
                await finishSearchInteraction(interaction);
            })
            .catch(() => {});
    }

    function captureSearchSelection() {
        panelSessionActive = false;
        if (!interactionReady && results.value.length > 0) {
            beginSearchInteractionSession();
        }
        const ready = interactionReady;
        interactionReady = null;
        panelSessionActive = false;
        return ready ? { ready, resultCount: results.value.length } : null;
    }

    function finishSearchSelection(
        selection: ReturnType<typeof captureSearchSelection>,
        opened: boolean
    ) {
        if (!selection) return;
        const { ready, resultCount } = selection;
        void ready
            .then(async (interaction) => {
                await settleSearchInteraction(interaction, {
                    hasResults: resultCount > 0,
                    resultCount,
                });
                await selectSearchResult(interaction, { category: 'file', opened });
                await finishSearchInteraction(interaction);
            })
            .catch(() => {});
    }

    // 2. 名称高亮匹配
    // 高亮分段属于搜索语义，放在搜索流程 composable 内统一维护。
    const matchTokens = computed(() => buildMatchTokens(searchQuery.value));

    /**
     * 将名称按匹配命中拆分为高亮片段。
     *
     * @param name 原始名称文本。
     * @returns 供模板渲染的高亮分段列表。
     */
    function getNameSegments(name: string): NameSegment[] {
        return splitNameByTokens(name, matchTokens.value);
    }

    // 3. 索引状态与搜索调度
    /**
     * 清除输入防抖计时器。
     *
     * @returns void
     */
    function clearDebounceTimer() {
        if (debounceTimer) {
            clearTimeout(debounceTimer);
            debounceTimer = null;
        }
    }

    /**
     * 刷新 native 快速搜索状态（失败仅记录日志）。
     *
     * @returns Promise<void>
     */
    async function refreshStatus() {
        try {
            await searchApi.getFileStatus();
        } catch (error) {
            log.warn('[QuickSearchPanel] Failed to get status:', error);
        }
    }

    /**
     * 准备或重建快速搜索索引。
     *
     * @param force 是否强制重建索引。
     * @returns Promise<void>
     */
    async function prepareIndex(force = false) {
        try {
            await searchApi.prepareFileIndex(force);
        } catch (error) {
            log.warn('[QuickSearchPanel] Failed to prepare index:', error);
        } finally {
            await refreshStatus();
        }
    }

    /**
     * 执行一次查询并同步面板展示状态。
     *
     * @param query 查询文本。
     * @returns Promise<void>
     */
    async function executeSearch(query: string) {
        const trimmedQuery = query.trim();
        if (!trimmedQuery && !options.referenceMode?.value) {
            if (options.handoff?.value) return;
            close();
            return;
        }

        // 相同查询且已有结果时跳过，避免失焦恢复等场景重复搜索覆盖多页结果。
        if (
            trimmedQuery === lastSearchedQuery &&
            session.snapshot.intent ===
                (options.referenceMode?.value ? 'file-reference' : 'launcher') &&
            results.value.length > 0 &&
            results.value.every((item) => session.resolve(item))
        ) {
            return;
        }

        const reqId = ++requestId.value;
        const searchTrace = createPerfTrace('quickSearch.query');
        // 点击统计与 native 查询并行加载：搜索通常更慢，等结果回来时统计多半已命中缓存。
        // 点击统计预取与原生搜索并行；统计实现不支持预取时退化为串行排序。
        void clickStats.prefetch(trimmedQuery);

        try {
            const snapshot = await session.search({
                query: trimmedQuery,
                intent: options.referenceMode?.value ? 'file-reference' : 'launcher',
                limit: PAGE_SIZE,
            });
            if (reqId !== requestId.value) return;
            if (snapshot.stale) return;
            if (searchQuery.value.trim() !== trimmedQuery || !enabled.value) return;
            for (const provider of snapshot.providers)
                if (provider.error)
                    log.error(
                        '[QuickSearchPanel] Search provider failed:',
                        provider.providerId,
                        provider.error
                    );
        } catch (error) {
            log.error('[QuickSearchPanel] Failed to search shortcuts:', error);
            if (reqId === requestId.value && !options.handoff?.value) {
                settleSearchInteractionSession(0);
                close();
                searchState.value = 'error';
            }
        } finally {
            searchTrace.end();
        }
    }

    /**
     * 跳转到指定页码重新执行当前查询。
     *
     * @param page 目标页码（0-indexed）。
     * @returns void
     */
    function goToPage() {
        const query = searchQuery.value.trim();
        if (!query && !options.referenceMode?.value) return;
        void executeSearch(query);
    }

    /** 就地改动后重跑当前查询：session.cancel 无条件作废旧 epoch、在途请求与改动前的 previous。 */
    async function refreshResults() {
        const query = searchQuery.value.trim();
        const round = ++refreshRound;
        refreshActive = round;
        clearDebounceTimer();
        pendingQuery.value = null;
        refreshKey = results.value[highlightedIndex.value]?.key ?? null;
        refreshCleared = false;
        requestId.value += 1;
        session.cancel();
        try {
            // Whether the list is asked for again follows the surface the user is looking at now.
            if (!roundVisible()) return;
            if (!query && !options.referenceMode?.value) return;
            await executeSearch(query);
        } finally {
            if (refreshActive === round) retireRefreshRound();
        }
    }

    /** A refresh follows the row the user moved to, not the row the write was made from. */
    function carryRefreshSelection() {
        if (refreshActive === null) return;
        refreshKey = results.value[highlightedIndex.value]?.key ?? null;
        // Nothing to carry means a late batch must not invent a row either.
        refreshCleared = refreshKey === null;
    }

    /** The user collapsed or left the list, so no late batch may pick that row out again. */
    function dropRefreshCarry() {
        if (refreshActive === null) return;
        refreshKey = null;
        refreshCleared = true;
    }

    // Leaving the surface is not a pause: the round in flight loses its claim on every batch.
    watch(
        [options.isOpen, enabled, () => options.handoff?.value ?? false],
        ([isOpen, isEnabled, isHandoff]) => {
            if (refreshActive === null || (isOpen && isEnabled && !isHandoff)) return;
            // Cancel with the round guard still up, so the cleared publish is the one dropped.
            session.cancel();
            retireRefreshRound();
        },
        { flush: 'sync' }
    );

    /**
     * 串行执行搜索任务，合并连续输入带来的重复请求。
     *
     * @param query 初始查询文本。
     * @returns Promise<void>
     */
    async function runSearchLoop(query: string) {
        let currentQuery = query.trim();
        if (!currentQuery && !options.referenceMode?.value) {
            if (!options.handoff?.value) {
                close();
            }
            return;
        }

        if (searchInFlight.value) {
            const active = session.snapshot;
            if (
                active.query === currentQuery &&
                active.intent === (options.referenceMode?.value ? 'file-reference' : 'launcher')
            )
                return;
            pendingQuery.value = currentQuery;
            session.cancel();
            return;
        }

        searchInFlight.value = true;
        try {
            while (true) {
                await executeSearch(currentQuery);

                const pending = pendingQuery.value;
                pendingQuery.value = null;
                if (pending === null) break;
                currentQuery = pending.trim();
            }
        } finally {
            searchInFlight.value = false;
            flushPendingLoads();
        }
    }

    /**
     * 以防抖方式调度搜索。
     *
     * @param query 查询文本。
     * @returns void
     */
    function scheduleSearch(query: string) {
        if (options.handoff?.value) return;
        clearDebounceTimer();
        // A typed query is a new intent, so the carried row and the round behind it are both spent.
        retireRefreshRound();
        if (
            session.restorePrevious({
                query: query.trim(),
                intent: options.referenceMode?.value ? 'file-reference' : 'launcher',
                limit: PAGE_SIZE,
            })
        ) {
            pendingQuery.value = null;
            return;
        }
        if (query.trim() !== lastSearchedQuery) searchState.value = 'loading';
        if (options.referenceMode?.value) {
            if (query.trim() !== lastSearchedQuery) {
                requestId.value += 1;
                resetLoadingState();
                highlightedIndex.value = -1;
                searchState.value = 'loading';
            } else if (results.value.length > 0) {
                requestId.value += 1;
                searchState.value = 'ready';
                if (options.autoSelectFirst?.value && highlightedIndex.value < 0)
                    highlightedIndex.value = 0;
            }
            emitOpenUpdate(results.value.length > 0 || options.isOpen.value);
        }
        if (
            session.snapshot.intent !==
            (options.referenceMode?.value ? 'file-reference' : 'launcher')
        ) {
            void runSearchLoop(query);
            return;
        }
        debounceTimer = setTimeout(() => {
            void runSearchLoop(query);
        }, DEBOUNCE_MS);
    }

    /**
     * 打开面板并立即执行当前查询。
     *
     * @returns void
     */
    function open() {
        if (!enabled.value) return;

        const query = searchQuery.value.trim();
        if (!query && !options.referenceMode?.value) {
            close();
            return;
        }

        beginSearchInteractionSession();
        void refreshStatus();
        void runSearchLoop(query);
    }

    /**
     * 关闭面板并清空结果状态。
     *
     * @returns void
     */
    function close() {
        settleSearchInteractionSession();
        clearDebounceTimer();
        lastSearchedQuery = '';
        searchState.value = 'idle';
        requestId.value += 1;
        pendingQuery.value = null;
        // Cancel while the round still owns the session, so its cleared publish is the dropped one.
        session.cancel();
        retireRefreshRound();
        resetLoadingState();
        emitOpenUpdate(false);
        if (!options.isOpen.value) resetResultState();
    }

    /**
     * 从外部触发搜索（页面层调用）。
     *
     * @param query 查询文本。
     * @returns void
     */
    function triggerSearch(query: string) {
        if (!enabled.value) return;

        if (!query.trim() && !options.referenceMode?.value) {
            close();
            return;
        }

        // Keep the surface out of the layout while results are pending. The parent
        // uses the open state to switch to intrinsic sizing, so opening here would
        // resize the host before the completed result or empty state can be measured.
        beginSearchInteractionSession();
        scheduleSearch(query);
    }

    // 4. 右键菜单
    const isContextMenuOpen = ref(false);

    const { open: openContextMenu, close: closeContextMenu } = useContextMenu<QuickShortcutItem>(
        createContextMenuItems,
        async (key, item) => {
            isContextMenuOpen.value = false;
            await handleContextMenuAction(key, item);
        },
        () => {
            isContextMenuOpen.value = false;
        }
    );

    async function handleContextMenuAction(key: string, item: QuickShortcutItem) {
        if (key === 'open-folder') {
            try {
                // Revealing a result in the OS file manager is an external-open action.
                await runResultAction('open_external', () => searchApi.revealFile(item.path));
            } catch (error) {
                log.error('[QuickSearchPanel] Failed to reveal in folder:', error);
            }
        } else if (key === 'copy-path') {
            try {
                // Copying a result's path has no dedicated category; it is an honest `other`.
                await runResultAction('other', () => writeClipboardText(item.path));
            } catch (error) {
                log.error('[QuickSearchPanel] Failed to copy path:', error);
            }
        }
    }

    function handleContextMenu(event: MouseEvent, index: number): boolean {
        const match = results.value[index];
        const item = match && session.resolve(match) ? fileSearchItem(match.result) : null;
        if (!item) return false;
        highlightedIndex.value = index;
        carryRefreshSelection();
        isContextMenuOpen.value = true;
        openContextMenu(event, item);
        return true;
    }

    function openContextMenuForItem(index: number): boolean {
        const match = results.value[index];
        const item = match && session.resolve(match) ? fileSearchItem(match.result) : null;
        if (!item) return false;
        const el = itemRefs.value[index];
        if (!el) return false;
        const rect = el.getBoundingClientRect();
        const syntheticEvent = new MouseEvent('contextmenu', {
            clientX: rect.left + rect.width / 2,
            clientY: rect.top + rect.height / 2,
            bubbles: true,
        });
        highlightedIndex.value = index;
        carryRefreshSelection();
        isContextMenuOpen.value = true;
        openContextMenu(syntheticEvent, item);
        return true;
    }

    function openContextMenuForHighlightedItem(): boolean {
        return highlightedIndex.value >= 0 ? openContextMenuForItem(highlightedIndex.value) : false;
    }

    function closeContextMenuAndReset() {
        isContextMenuOpen.value = false;
        closeContextMenu();
    }

    // Item interactions
    function getHighlightedItem(): SearchMatch | null {
        if (highlightedIndex.value < 0) return null;
        const item = results.value[highlightedIndex.value];
        return item && searchQuery.value.trim() === lastSearchedQuery
            ? session.resolve(item)
            : null;
    }

    function getReferenceCandidate(
        index?: number,
        expectedQuery = searchQuery.value
    ): QuickShortcutItem | null {
        if (
            !enabled.value ||
            !options.isOpen.value ||
            options.handoff?.value ||
            (!options.referenceMode?.value && !searchQuery.value.trim()) ||
            (options.referenceMode?.value && searchState.value !== 'ready') ||
            searchQuery.value.trim() !== lastSearchedQuery ||
            expectedQuery.trim() !== lastSearchedQuery
        )
            return null;
        const match = index === undefined ? getHighlightedItem() : results.value[index];
        const current = match ? session.resolve(match) : null;
        return current?.result.completionAction?.kind === 'file.reference'
            ? fileSearchItem(current.result)
            : null;
    }

    async function openHighlightedItem() {
        await handleItemClick(highlightedIndex.value);
    }

    /**
     * 处理结果项点击并打开对应路径。
     *
     * @param index 点击项索引。
     * @returns Promise<void>
     */
    async function handleItemClick(index: number) {
        const item = results.value[index];
        if (
            !item ||
            !session.resolve(item) ||
            searchQuery.value.trim() !== lastSearchedQuery ||
            !enabled.value ||
            options.handoff?.value
        )
            return;

        highlightedIndex.value = index;
        carryRefreshSelection();
        const selection = fileSearchItem(item.result) ? captureSearchSelection() : null;
        let opened = false;
        try {
            const outcome = await session.activate(item, 'primary', {
                ...options.getActivationContext?.(),
                signal: new AbortController().signal,
            });
            opened = outcome.status === 'completed' || outcome.status === 'started';
            options.onActionOutcome?.(outcome);
        } catch (error) {
            log.error('[QuickSearchPanel] Failed to open path:', error);
            options.onActionOutcome?.({ status: 'failed' });
        }
        finishSearchSelection(selection, opened);
    }

    return {
        prepareIndex,
        session,
        searchState,
        open,
        close,
        settleInteraction: settleSearchInteractionSession,
        getHighlightedItem,
        getReferenceCandidate,
        openHighlightedItem,
        triggerSearch,
        refreshResults,
        carryRefreshSelection,
        dropRefreshCarry,
        goToPage,
        getNameSegments,
        scheduleSearch,
        handleContextMenu,
        openContextMenuForItem,
        openContextMenuForHighlightedItem,
        handleItemClick,
        isContextMenuOpen,
        closeContextMenuAndReset,
        cleanup: () => {
            unsubscribe();
            session.dispose();
            clearDebounceTimer();
            pruneIconMaps(true);
            // Unmount is an abandon path: release any handle that never reached
            // a real close or selection, without fabricating a completed search.
            const ready = interactionReady;
            interactionReady = null;
            panelSessionActive = false;
            if (ready) {
                void ready
                    .then((interaction) => finishSearchInteraction(interaction))
                    .catch(() => {});
            }
        },
    };
}

// --- 状态 composable ---

function useQuickSearchState(options: UseQuickSearchLogicOptions) {
    const { open, emitOpenUpdate } = options;

    const results = ref<SearchMatch[]>([]);
    const highlightedIndex = ref(-1);
    const itemRefs = ref<HTMLElement[]>([]);
    const scrollRef = ref<HTMLElement | null>(null);
    const requestId = ref(0);
    const searchInFlight = ref(false);
    const pendingQuery = ref<string | null>(null);
    const currentPage = ref(0);
    const totalFiles = ref(0);
    const totalResults = ref(0);
    const nextOffset = ref(0);

    const layout = useLayout({
        isOpen: open,
        results,
        highlightedIndex,
        scrollRef,
        compact: options.compact,
        forceList: computed(() => results.value.some((match) => match.result.kind === 'knowledge')),
        maxHeight: options.maxHeight,
    });

    const assets = useAssetLoader({
        isOpen: open,
        results: computed(() => results.value.map((match) => fileSearchItem(match.result))),
        requestId,
        searchInFlight,
        pendingQuery,
        gridColumns: layout.gridColumns,
        gridGap: layout.gridGap,
        selectionMaxHeight: layout.selectionMaxHeight,
        scrollRef,
        viewMode: layout.viewMode,
        rowHeight: layout.rowHeight,
    });

    /**
     * 重置当前结果与布局状态。
     *
     * @returns void
     */
    function resetResultState() {
        results.value = [];
        highlightedIndex.value = -1;
        itemRefs.value = [];
        currentPage.value = 0;
        totalFiles.value = 0;
        totalResults.value = 0;
        nextOffset.value = 0;
        layout.resetLayoutState();
    }

    return {
        state: {
            emitOpenUpdate,
            isOpen: open,
            results,
            highlightedIndex,
            itemRefs,
            requestId,
            searchInFlight,
            pendingQuery,
            currentPage,
            totalFiles,
            totalResults,
            nextOffset,
            resetResultState,
            setVisibleRows: layout.setVisibleRows,
            syncLayout: layout.syncLayout,
            scheduleIconLoad: assets.scheduleIconLoad,
            scheduleImageLoad: assets.scheduleImageLoad,
            flushPendingLoads: assets.flushPendingLoads,
            resetLoadingState: assets.resetLoadingState,
            pruneIconMaps: assets.pruneIconMaps,
        },
        deps: {
            scrollRef,
            layout,
            assets,
        },
    };
}

// --- 主 composable ---

export function useQuickSearchLogic(
    options: UseQuickSearchLogicOptions,
    deps: UseQuickSearchDeps = {}
) {
    const { open, searchQuery, enabled, emitOpenUpdate, handoff, referenceMode } = options;

    const {
        state: {
            results,
            highlightedIndex,
            itemRefs,
            requestId,
            searchInFlight,
            pendingQuery,
            currentPage,
            totalFiles,
            totalResults,
            nextOffset,
            resetResultState,
            setVisibleRows,
            syncLayout,
            scheduleIconLoad,
            scheduleImageLoad,
            flushPendingLoads,
            resetLoadingState,
            pruneIconMaps,
        },
        deps: { scrollRef, layout, assets },
    } = useQuickSearchState(options);

    const isLoadingMore = ref(false);
    // 每次 loadMore 递增；只有最后一次请求可以提交结果或清除 loading。
    let loadMoreGeneration = 0;

    const quickSearch = useQuickSearchFlow(
        {
            searchQuery,
            enabled,
            emitOpenUpdate,
            isOpen: open,
            handoff,
            referenceMode,
            autoSelectFirst: options.compact,
            showEmptyResults: options.compact,
            getActivationContext: options.getActivationContext,
            onActionOutcome: options.onActionOutcome,
            results,
            highlightedIndex,
            itemRefs,
            requestId,
            searchInFlight,
            pendingQuery,
            currentPage,
            totalFiles,
            totalResults,
            nextOffset,
            resetResultState,
            setVisibleRows,
            syncLayout,
            scheduleIconLoad,
            scheduleImageLoad,
            flushPendingLoads,
            resetLoadingState,
            pruneIconMaps,
        },
        deps
    );

    // 5. 无限滚动懒加载
    /**
     * 加载下一页文件结果并追加到当前列表。
     * 由滚动事件触发，使用 nextOffset 避免前端计算偏移错位。
     */
    async function loadMore() {
        // 正在加载时不重复发请求（滚动事件可能连续触发）。
        if (isLoadingMore.value) return;
        if (!quickSearch.session.snapshot.providers.some((provider) => provider.nextCursor)) return;

        const generation = ++loadMoreGeneration;
        isLoadingMore.value = true;
        const query = searchQuery.value.trim();
        const reqId = requestId.value;
        try {
            const savedScrollTop = scrollRef.value?.scrollTop ?? 0;
            await quickSearch.session.loadMore();
            if (reqId !== requestId.value || query !== searchQuery.value.trim() || !enabled.value)
                return;
            currentPage.value++;
            await nextTick();
            requestAnimationFrame(() => {
                if (scrollRef.value) {
                    scrollRef.value.scrollTop = savedScrollTop;
                }
            });
            assets.scheduleIconLoad(requestId.value, false);
            assets.scheduleImageLoad(requestId.value, false);
        } catch (error) {
            log.error('[QuickSearchPanel] Failed to load more:', error);
        } finally {
            if (generation === loadMoreGeneration) {
                isLoadingMore.value = false;
            }
        }
    }

    function handleScrollWithLoadMore() {
        assets.handleScroll();
        const el = scrollRef.value;
        if (!el || isLoadingMore.value) return;
        if (el.scrollTop + el.clientHeight >= el.scrollHeight - 200) {
            void loadMore();
        }
    }

    // Keyboard navigation
    function moveSelection(direction: 'up' | 'down' | 'left' | 'right') {
        if (referenceMode?.value && quickSearch.searchState.value !== 'ready') return false;
        const moved = layout.moveSelection(direction);
        if (moved) quickSearch.carryRefreshSelection();
        return moved;
    }

    // 6. 生命周期与状态同步
    watch(open, (isOpen) => {
        if (isOpen) {
            if (results.value.length > 0) {
                layout.updateLayout();
                if (highlightedIndex.value >= 0) {
                    layout.scrollHighlightedIntoView();
                }
            } else {
                void syncLayout();
            }
            assets.scheduleIconLoad(requestId.value, false);
            assets.scheduleImageLoad(requestId.value, false);
        } else {
            // The parent closes this prop only after the card/handoff transition settles.
            resetResultState();
            pruneIconMaps(true);
            void nextTick(() => {
                if (scrollRef.value) scrollRef.value.scrollTop = 0;
            });
        }
    });

    // Expansion and layout switches reveal rows without necessarily causing a scroll.
    watch(
        [layout.selectionMaxHeight, layout.gridColumns, layout.viewMode],
        () => {
            assets.scheduleIconLoad(requestId.value, true);
            assets.scheduleImageLoad(requestId.value, false);
        },
        { flush: 'post' }
    );

    watch(
        [searchQuery, enabled, () => referenceMode?.value ?? false],
        ([query, isEnabled]) => {
            if (!isEnabled || (!open.value && !referenceMode?.value) || handoff?.value) return;
            quickSearch.scheduleSearch(query);
        },
        { flush: 'post' }
    );

    onMounted(() => {
        void quickSearch.prepareIndex(false);
        if (referenceMode?.value && enabled.value) quickSearch.triggerSearch(searchQuery.value);
        window.addEventListener('resize', handleViewportResize);
    });

    onUnmounted(() => {
        quickSearch.cleanup();
        window.removeEventListener('resize', handleViewportResize);
    });

    watch(enabled, (val) => {
        if (!val && open.value) {
            requestCloseFromPanel();
        }
    });

    /**
     * 处理视口变化并同步布局。
     *
     * @returns void
     */
    function handleViewportResize() {
        if (!open.value || results.value.length === 0) return;
        layout.updateLayout();
    }

    function requestCloseFromPanel() {
        quickSearch.close();
    }

    /**
     * 收缩面板到默认折叠态，清除高亮并重置滚动位置。
     * 用于 Escape 键触发的"回到初始状态"操作。
     */
    function collapseToDefault() {
        highlightedIndex.value = -1;
        layout.setVisibleRows(COLLAPSED_VISIBLE_ROWS);
        layout.updateLayout();
        void nextTick(() => {
            if (scrollRef.value) {
                scrollRef.value.scrollTop = 0;
            }
        });
    }

    // Return
    return {
        items: results,
        results: computed(() =>
            results.value.flatMap((match) => {
                const file = fileSearchItem(match.result);
                return file ? [file] : [];
            })
        ),
        searchState: quickSearch.searchState,
        highlightedIndex,
        itemRefs,
        scrollRef,
        viewportHeight: layout.selectionMaxHeight,
        viewportPadding: layout.edgeSpace,
        gridStyle: layout.gridStyle,
        handleWheel: layout.handleWheel,
        moveSelection,
        iconMap: assets.iconMap,
        imagePreviewMap: assets.imagePreviewMap,
        isImageItem: assets.isImageItem,
        getItemHoverTitle: assets.getItemHoverTitle,
        handleScroll: handleScrollWithLoadMore,
        isContextMenuOpen: quickSearch.isContextMenuOpen,
        closeContextMenu: quickSearch.closeContextMenuAndReset,
        getNameSegments: quickSearch.getNameSegments,
        handleItemClick: quickSearch.handleItemClick,
        handleContextMenu: quickSearch.handleContextMenu,
        openContextMenuForItem: quickSearch.openContextMenuForItem,
        openContextMenuForHighlightedItem: quickSearch.openContextMenuForHighlightedItem,
        open: quickSearch.open,
        close: requestCloseFromPanel,
        settleInteraction: quickSearch.settleInteraction,
        getHighlightedItem: quickSearch.getHighlightedItem,
        getReferenceCandidate: quickSearch.getReferenceCandidate,
        openHighlightedItem: quickSearch.openHighlightedItem,
        triggerSearch: quickSearch.triggerSearch,
        refreshResults: quickSearch.refreshResults,
        carryRefreshSelection: quickSearch.carryRefreshSelection,
        dropRefreshCarry: quickSearch.dropRefreshCarry,
        goToPage: quickSearch.goToPage,
        goToNextPage: () => quickSearch.goToPage(),
        goToPreviousPage: () => quickSearch.goToPage(),
        loadMore,
        currentPage,
        totalFiles,
        totalResults,
        isLoadingMore,
        viewMode: layout.viewMode,
        toggleViewMode: layout.toggleViewMode,
        collapseToDefault,
    };
}
