import { computed, nextTick, onBeforeUnmount, onMounted, type Ref, ref, watch } from 'vue';

import { log } from '@/app/api/diagnostics';
import type {
    KnowledgeReadResult,
    KnowledgeSearchResult,
    SearchApi,
    SearchMatch,
} from '@/app/api/search/queries';
import { openExternalLink } from '@/app/api/windows/external';
import type { ResultPanel } from '@/components/ui/result-panel';
import { useMotion } from '@/composables/useMotion';
import {
    KNOWLEDGE_READER_LAYOUT,
    SEARCH_SURFACE_MOTION,
    SearchWindowSizePreset,
} from '@/config/searchWindow';
import { t } from '@/i18n';

import { knowledgeKeyboardOwner } from '../knowledgeKeyboard';

interface ReaderOptions {
    panel: Ref<InstanceType<typeof ResultPanel> | undefined>;
    selected: Readonly<Ref<SearchMatch<KnowledgeSearchResult> | null>>;
    query: Readonly<Ref<string>>;
    viewportHeight: Readonly<Ref<number>>;
    viewport: Ref<HTMLElement | null>;
    search: SearchApi;
    draftContext: () => unknown;
    reference: (item: KnowledgeReadResult) => void;
    contentResize: () => void;
}

/** One write's claim on the reader: held by its caller, spendable once. */
export interface KnowledgeRestoreTicket {
    readonly id: string;
    readonly query: string;
    readonly intent: number;
    readonly token: number;
}

export function useKnowledgeReader(options: ReaderOptions) {
    const { duration } = useMotion();
    const reader = ref<HTMLElement | null>(null);
    const body = ref<HTMLElement | null>(null);
    const item = ref<KnowledgeReadResult | null>(null);
    const expanded = ref(false);
    const loading = ref(false);
    const acting = ref(false);
    const failure = ref<'read' | 'unavailable' | 'updated' | 'open' | null>(null);
    const cardWidth = ref(0);
    const viewportFloor = ref(0);
    let selectionEpoch = 0;
    let actionEpoch = 0;
    // Every user reading decision raises this, so a ticket issued before it no longer opens anything.
    let readIntent = 0;
    let restoreSeq = 0;
    let restore: KnowledgeRestoreTicket | null = null;
    let pendingRead: Promise<KnowledgeReadResult | null> | null = null;
    let returnFocus: HTMLElement | null = null;
    let returnScroll = 0;
    let observedCard: Element | null = null;
    const root = () => {
        const element: unknown = options.panel.value?.$el;
        return element instanceof HTMLElement ? element : null;
    };
    const draftEditor = () =>
        root()
            ?.closest('[data-testid="search-view-card"]')
            ?.querySelector<HTMLElement>(
                '[data-testid="search-bar"] [contenteditable="true"], [data-testid="search-bar"] input, [data-testid="search-bar"] textarea, input[data-testid="search-bar"]'
            );
    function draftSnapshot() {
        const editor = draftEditor();
        return JSON.stringify([
            options.draftContext(),
            editor instanceof HTMLInputElement || editor instanceof HTMLTextAreaElement
                ? editor.value
                : editor?.innerHTML,
        ]);
    }
    const visible = computed(
        () =>
            !!options.selected.value &&
            (expanded.value || cardWidth.value >= KNOWLEDGE_READER_LAYOUT.splitWidth)
    );
    const width = computed(() => (expanded.value ? '100%' : visible.value ? '50%' : '0%'));
    const transition = computed(() => ({
        duration: duration(SEARCH_SURFACE_MOTION.durationMs) / 1000,
        ease: [...SEARCH_SURFACE_MOTION.easing] as [number, number, number, number],
    }));
    const height = computed(() =>
        options.selected.value && failure.value !== 'unavailable'
            ? Math.max(options.viewportHeight.value, viewportFloor.value)
            : options.viewportHeight.value
    );
    const error = computed(() =>
        failure.value
            ? t(
                  (
                      {
                          read: 'search.results.knowledgeReadFailed',
                          unavailable: 'search.results.unavailable',
                          updated: 'search.results.knowledgeUpdated',
                          open: 'search.results.actionFailed',
                      } as const
                  )[failure.value]
              )
            : ''
    );

    function measure() {
        const element = root();
        if (!element) return;
        const card = element.closest('[data-testid="search-view-card"]') ?? element;
        cardWidth.value = card.getBoundingClientRect().width;
        const editor = card.querySelector('[data-testid="search-bar"]');
        const editorHeight =
            editor?.getBoundingClientRect().height || SearchWindowSizePreset.normal.height;
        viewportFloor.value = Math.max(
            0,
            KNOWLEDGE_READER_LAYOUT.minimumCardHeight -
                editorHeight -
                (options.panel.value?.getChromeHeight() ?? 0)
        );
        if (observedCard !== card) {
            resizeObserver?.disconnect();
            resizeObserver?.observe(card);
            observedCard = card;
        }
    }
    const resizeObserver =
        typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);

    function restoreFocus() {
        if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
        returnFocus = null;
    }

    function invalidate() {
        selectionEpoch++;
        actionEpoch++;
        pendingRead = null;
        loading.value = false;
        acting.value = false;
        item.value = null;
        failure.value = null;
        if (expanded.value && reader.value?.contains(document.activeElement)) restoreFocus();
        expanded.value = false;
    }

    watch(
        [
            () => options.selected.value?.key,
            () => options.selected.value?.epoch,
            () => options.selected.value?.generation,
            options.query,
        ],
        invalidate,
        { flush: 'sync' }
    );

    watch(options.query, () => readIntent++, { flush: 'sync' });

    async function read(): Promise<KnowledgeReadResult | null> {
        if (item.value) return item.value;
        if (pendingRead) return pendingRead;
        const selected = options.selected.value;
        if (!selected) return null;
        const epoch = selectionEpoch;
        loading.value = true;
        failure.value = null;
        const request = (async () => {
            try {
                const stored = await options.search.readKnowledge(selected.result.id);
                if (epoch !== selectionEpoch) return null;
                if (!stored || stored.id !== selected.result.id) {
                    failure.value = 'unavailable';
                    return null;
                }
                item.value = selected.result.knowledge.match
                    ? { ...stored, match: selected.result.knowledge.match }
                    : stored;
                return item.value;
            } catch {
                if (epoch === selectionEpoch) {
                    failure.value = 'read';
                    log.warn('[KnowledgeReader] Local read failed', selected.result.id);
                }
                return null;
            } finally {
                if (epoch === selectionEpoch) {
                    pendingRead = null;
                    loading.value = false;
                }
            }
        })();
        pendingRead = request;
        return request;
    }

    watch(
        [visible, () => options.selected.value?.key, () => options.selected.value?.generation],
        () => {
            if (visible.value) void read();
        },
        { flush: 'post' }
    );
    watch(
        [height, expanded, () => options.selected.value?.key],
        () => {
            measure();
            options.contentResize();
        },
        { flush: 'post' }
    );
    watch(options.panel, measure, { flush: 'post' });
    watch(
        item,
        async (current) => {
            if (!current) return;
            await nextTick();
            if (current !== item.value || !body.value) return;
            const hit = body.value.querySelector<HTMLElement>('[data-knowledge-match]');
            const lineHeight = Number.parseFloat(getComputedStyle(body.value).lineHeight) || 0;
            body.value.scrollTop = hit
                ? Math.max(0, hit.offsetTop - body.value.offsetTop - lineHeight)
                : 0;
        },
        { flush: 'post' }
    );

    async function expand() {
        if (!options.selected.value || expanded.value) return;
        const active =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const editor = draftEditor();
        returnFocus = active?.matches('input, textarea, [contenteditable="true"]')
            ? active
            : (editor ?? active);
        returnScroll = options.viewport.value?.scrollTop ?? 0;
        expanded.value = true;
        readIntent++;
        const epoch = selectionEpoch;
        await nextTick();
        if (epoch !== selectionEpoch || !expanded.value) return;
        reader.value?.focus({ preventScroll: true });
        await read();
    }

    function close() {
        actionEpoch++;
        readIntent++;
        acting.value = false;
        expanded.value = false;
        restoreFocus();
        const epoch = selectionEpoch;
        void nextTick(() => {
            if (epoch === selectionEpoch && options.viewport.value)
                options.viewport.value.scrollTop = returnScroll;
        });
    }

    async function activate(action: 'reference' | 'source') {
        if (acting.value || !options.selected.value) return;
        const epoch = selectionEpoch;
        const activation = ++actionEpoch;
        const draft = draftSnapshot();
        acting.value = true;
        const current = () => epoch === selectionEpoch && activation === actionEpoch;
        try {
            const previous = await read();
            if (!previous || !current()) return;
            const fresh = await options.search.readKnowledge(previous.id);
            if (!current()) return;
            if (!fresh || fresh.id !== previous.id) {
                item.value = null;
                failure.value = 'unavailable';
                return;
            }
            if (
                fresh.contentHash !== previous.contentHash ||
                fresh.body !== previous.body ||
                fresh.note !== previous.note
            ) {
                item.value = { ...fresh, match: undefined };
                failure.value = 'updated';
                return;
            }
            if (action === 'reference') {
                if (draft !== draftSnapshot()) return;
                const citation = previous.match ? { ...fresh, match: previous.match } : fresh;
                close();
                options.reference(citation);
            } else {
                await openExternalLink(fresh.openUrl);
            }
        } catch {
            if (current()) {
                failure.value = action === 'source' ? 'open' : 'read';
                log.warn('[KnowledgeReader] Action failed', action);
            }
        } finally {
            if (current()) acting.value = false;
        }
    }

    /** A write result may only replace the reply the reader is still on, never its successor. */
    function applyNote(updated: KnowledgeReadResult): boolean {
        if (!item.value || item.value.id !== updated.id) return false;
        const match = item.value.match?.field === 'body' ? item.value.match : undefined;
        item.value = { ...updated, match };
        failure.value = null;
        return true;
    }

    /** Only the reader open on this very reply may be reopened, and only by its own receipt. */
    function requestRestore(id: string): KnowledgeRestoreTicket | null {
        const selected = options.selected.value;
        if (!expanded.value || !selected || selected.result.id !== id) return null;
        restore = { id, query: options.query.value, intent: readIntent, token: ++restoreSeq };
        return restore;
    }

    // The reopened reply is re-read, never taken from the snapshot the write returned.
    function applyRestore(ticket: KnowledgeRestoreTicket | null): boolean {
        if (!ticket || restore?.token !== ticket.token) return false;
        restore = null;
        const selected = options.selected.value;
        if (
            ticket.intent !== readIntent ||
            ticket.query !== options.query.value ||
            !selected ||
            selected.result.id !== ticket.id
        )
            return false;
        void expand();
        return true;
    }

    /** Leaving the surface is a reading decision of its own: nothing late may bring the reader back. */
    function cancelRestore() {
        restore = null;
        readIntent++;
    }

    /** A removed reply must not stay readable from the cached passage either. */
    function forget(id: string) {
        if (restore?.id === id) restore = null;
        if (options.selected.value?.result.id !== id && item.value?.id !== id) return;
        selectionEpoch++;
        actionEpoch++;
        pendingRead = null;
        item.value = null;
        loading.value = false;
        acting.value = false;
        failure.value = null;
        if (expanded.value) {
            expanded.value = false;
            readIntent++;
            restoreFocus();
        }
    }

    function handleKeydown(event: KeyboardEvent) {
        const panel = root();
        if (!panel || event.defaultPrevented || knowledgeKeyboardOwner(event) !== panel) return;
        if (
            event.isComposing ||
            event.keyCode === 229 ||
            event.ctrlKey ||
            event.metaKey ||
            event.altKey ||
            event.shiftKey
        )
            return;
        const target = event.target instanceof Element ? event.target : null;
        const inReader = !!target?.closest('[data-search-knowledge-reader]');
        if (!['Enter', 'Tab', 'Escape', 'Esc'].includes(event.key)) return;
        if (event.key === 'Enter' && inReader && target?.closest('button, a, input, textarea'))
            return;
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        if (event.key === 'Escape' || event.key === 'Esc') close();
        else if (event.key === 'Tab') void activate('reference');
        else if (expanded.value && inReader) void activate('source');
        else void expand();
    }

    onMounted(() => {
        measure();
        document.addEventListener('keydown', handleKeydown, true);
        window.addEventListener('resize', measure);
    });
    onBeforeUnmount(() => {
        readIntent++;
        invalidate();
        resizeObserver?.disconnect();
        document.removeEventListener('keydown', handleKeydown, true);
        window.removeEventListener('resize', measure);
    });

    return {
        reader,
        body,
        item,
        expanded,
        visible,
        width,
        height,
        transition,
        loading,
        acting,
        error,
        expand,
        close,
        retry: read,
        applyNote,
        requestRestore,
        applyRestore,
        cancelRestore,
        forget,
        reference: () => activate('reference'),
        openSource: () => activate('source'),
    };
}
