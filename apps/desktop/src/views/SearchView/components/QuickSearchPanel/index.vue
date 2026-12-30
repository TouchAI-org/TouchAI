<!--
  - Copyright (c) 2026. Qian Cheng. Licensed under GPL v3
  -->

<template>
    <ResultPanel
        v-if="(results.length > 0 || props.open) && (compact || panelState?.kind !== 'empty')"
        ref="panel"
        data-testid="quick-search-panel"
        :data-knowledge-keyboard="selectedKnowledge ? 'selected' : undefined"
        :layout="viewMode"
        :floating="compact"
        :joined="compact"
        :list-id="referenceMode ? listId : undefined"
        :list-label="referenceMode ? t('search.results.files') : undefined"
        :active-item-id="activeItemId"
        :max-height="maxHeight"
        :viewport-height="panelState ? undefined : readerHeight"
        :viewport-padding="viewportPadding"
        :row-height="compact && !selectedKnowledge ? RESULT_COMPACT_ROW_HEIGHT : undefined"
        :preview-expanded="readerExpanded"
        :preserve-focus="referenceMode"
        :state="panelState"
        :status="statusGroups"
        :shortcuts="shortcuts"
        :busy="isLoadingMore || (referenceMode && searchState === 'loading' && results.length > 0)"
        @viewport-change="assignScrollRef"
        @scroll="handleScroll"
        @wheel="handleWheel"
        @blank-click="handleBlankSurfaceClick"
        @content-resize="emit('contentResize')"
    >
        <div
            :class="viewMode === 'grid' ? 'quick-search-grid' : 'flex w-full shrink-0 flex-col'"
            :style="viewMode === 'grid' ? gridStyle : undefined"
            @click.self="handleBlankSurfaceClick"
        >
            <ResultItem
                v-for="(item, index) in results"
                :id="referenceMode ? `${listId}-${index}` : undefined"
                :key="item.key"
                :ref="(el) => assignItemRef(el, index)"
                :role="referenceMode ? 'option' : undefined"
                :aria-selected="referenceMode ? index === highlightedIndex : undefined"
                :aria-disabled="referenceMode && searchState !== 'ready' ? true : undefined"
                :tabindex="referenceMode ? -1 : undefined"
                :layout="viewMode"
                :compact="compact"
                :label="item.result.label"
                :description="item.result.description"
                :tooltip="item.result.description"
                :disabled="item.result.disabled"
                :segments="getNameSegments(item.result.label)"
                :icon-src="getResultIcon(item)"
                :icon-fit="isImageItem(fileSearchItem(item.result)) ? 'cover' : 'contain'"
                :highlighted="index === highlightedIndex"
                @click="handleResultClick(index)"
                @contextmenu="handleRowContextMenu($event, index)"
            />
        </div>
        <template v-if="!compact && results.length && !hasKnowledgeResults" #actions>
            <ResultShortcut
                data-testid="quick-search-view-toggle"
                as="button"
                :keys="viewToggleKeys"
                :label="viewToggleLabel"
                separator="+"
                :aria-label="viewToggleLabel"
                @mousedown.prevent
                @click="toggleViewMode"
            />
        </template>
        <template #preview>
            <motion.div
                data-slot="result-panel-preview"
                class="relative min-w-0 shrink-0 overflow-hidden bg-search-surface"
                :initial="false"
                :animate="{ width: readerWidth }"
                :transition="readerTransition"
            >
                <article
                    v-if="readerVisible"
                    :ref="assignKnowledgeReader"
                    data-testid="knowledge-reader"
                    data-search-knowledge-reader
                    :data-mode="readerExpanded ? 'full' : 'split'"
                    :aria-label="t('search.results.knowledgePreview')"
                    :aria-busy="readerLoading || readerActing"
                    tabindex="-1"
                    class="flex h-full min-h-0 flex-col gap-3 px-4 py-2 text-left outline-none"
                    :class="readerExpanded ? '' : 'border-l border-search-border pl-5'"
                >
                    <header class="flex min-w-0 shrink-0 items-start gap-2">
                        <Button
                            v-if="readerExpanded"
                            variant="ghost"
                            size="icon-sm"
                            :aria-label="t('search.results.back')"
                            @click="closeKnowledgePreview"
                        >
                            <IconArrowLeft aria-hidden="true" />
                        </Button>
                        <div v-if="knowledgePreview" class="flex min-w-0 flex-1 flex-col gap-1">
                            <strong class="text-sm leading-6 text-search-text">
                                {{ knowledgePreview.title }}
                            </strong>
                            <Button
                                variant="chrome"
                                layout="bare"
                                type="button"
                                class="block truncate text-left text-xs leading-5 text-search-muted outline-none focus-visible:underline enabled:hover:text-search-text enabled:hover:underline"
                                :title="knowledgePreview.openUrl"
                                :disabled="readerActing"
                                @click="openKnowledgeSource"
                            >
                                {{ knowledgePreview.openUrl }}
                            </Button>
                            <span
                                v-if="knowledgePreview.author"
                                class="text-xs leading-5 text-search-muted"
                            >
                                {{ knowledgePreview.author }}
                            </span>
                        </div>
                    </header>
                    <EmptyState
                        v-if="readerError"
                        type="error"
                        size="inline"
                        :title="readerError"
                        class="shrink-0 justify-start px-0 py-0"
                    >
                        <template v-if="!knowledgePreview" #actions>
                            <Button
                                data-testid="knowledge-reader-retry"
                                variant="ghost"
                                size="xs"
                                :disabled="readerLoading"
                                @click="retryKnowledgeRead"
                            >
                                {{ t('common.retry') }}
                            </Button>
                        </template>
                    </EmptyState>
                    <p v-if="readerLoading" role="status" class="text-sm text-search-muted">
                        {{ t('search.results.knowledgeLoading') }}
                    </p>
                    <div
                        v-if="knowledgePreview"
                        :ref="assignKnowledgeBody"
                        data-scroll-fade
                        :style="knowledgeBodyFadeStyle"
                        class="relative min-h-0 flex-1 overflow-y-auto pr-2 text-sm leading-7 text-search-text select-text"
                    >
                        <p
                            v-if="knowledgePreview.coverage === 'excerpt'"
                            class="mb-2 text-xs leading-5 text-search-muted"
                        >
                            {{ t('search.results.savedExcerpt') }}
                        </p>
                        <p data-testid="knowledge-reader-body" class="whitespace-pre-wrap">
                            <template v-if="knowledgePreviewBody">
                                <span>{{ knowledgePreviewBody.before }}</span>
                                <span
                                    data-knowledge-match
                                    class="underline decoration-search-muted underline-offset-4"
                                    :class="
                                        knowledgePreview.match?.source === 'semantic'
                                            ? 'decoration-dotted'
                                            : 'decoration-solid'
                                    "
                                >
                                    {{ knowledgePreviewBody.hit }}
                                </span>
                                <span>{{ knowledgePreviewBody.after }}</span>
                            </template>
                            <template v-else>
                                {{ knowledgePreview.body || t('search.results.noSavedBody') }}
                            </template>
                        </p>
                        <div
                            v-if="knowledgePreview.note"
                            data-testid="knowledge-reader-note"
                            class="mt-3 flex flex-col gap-1 border-t border-search-border pt-3"
                        >
                            <span class="text-xs leading-5 text-search-muted">
                                {{ t('search.results.myNote') }}
                            </span>
                            <p class="whitespace-pre-wrap">
                                <template v-if="knowledgePreviewNote">
                                    <span>{{ knowledgePreviewNote.before }}</span>
                                    <span
                                        data-knowledge-match
                                        class="underline decoration-search-muted underline-offset-4"
                                        :class="
                                            knowledgePreview.match?.source === 'semantic'
                                                ? 'decoration-dotted'
                                                : 'decoration-solid'
                                        "
                                    >
                                        {{ knowledgePreviewNote.hit }}
                                    </span>
                                    <span>{{ knowledgePreviewNote.after }}</span>
                                </template>
                                <template v-else>{{ knowledgePreview.note }}</template>
                            </p>
                        </div>
                    </div>
                    <footer
                        v-if="knowledgePreview"
                        class="flex shrink-0 flex-wrap items-center gap-2"
                    >
                        <Button
                            v-if="!readerExpanded"
                            data-testid="knowledge-reader-expand"
                            variant="ghost"
                            size="sm"
                            @click="expandKnowledgePreview"
                        >
                            {{ t('search.results.read') }}
                        </Button>
                        <Button
                            variant="secondary"
                            size="sm"
                            :disabled="readerActing"
                            @click="referenceKnowledgePreview"
                        >
                            {{ t('search.results.reference') }}
                        </Button>
                        <Button
                            data-testid="knowledge-note-edit"
                            variant="ghost"
                            size="sm"
                            @click="openKnowledgeNote($event.currentTarget)"
                        >
                            {{ t('search.results.knowledgeEditNote') }}
                        </Button>
                        <Button
                            data-testid="knowledge-delete"
                            variant="ghost"
                            size="sm"
                            class="text-text-danger"
                            :title="knowledgePreview.title"
                            :disabled="knowledgeDeleting"
                            @click="deleteKnowledgeItem"
                        >
                            {{ t('common.delete') }}
                        </Button>
                    </footer>
                    <EmptyState
                        v-if="knowledgeDeleteFailed"
                        data-testid="knowledge-delete-error"
                        :data-knowledge-delete-target="knowledgeDeleteFailedOn"
                        type="error"
                        size="inline"
                        :title="t('search.results.knowledgeDeleteFailed')"
                        class="shrink-0 justify-start px-0 py-0"
                    >
                        <template #actions>
                            <Button
                                data-testid="knowledge-delete-retry"
                                variant="ghost"
                                size="xs"
                                :disabled="knowledgeDeleting"
                                @click="deleteKnowledgeItem"
                            >
                                {{ t('common.retry') }}
                            </Button>
                        </template>
                    </EmptyState>
                </article>
            </motion.div>
        </template>
    </ResultPanel>
    <KnowledgeNoteDialog
        ref="noteDialog"
        :open="noteOpen"
        :target="noteTarget"
        @saved="handleNoteSaved"
        @unavailable="handleNoteUnavailable"
        @reload="handleNoteReload"
        @dismiss="closeKnowledgeNote"
    />
</template>

<script setup lang="ts">
    import { motion } from 'motion-v';
    import type { ComponentPublicInstance } from 'vue';
    import { computed, onBeforeUnmount, ref, toRef, useId, watch } from 'vue';

    import type {
        KnowledgeReadResult,
        KnowledgeSearchResult,
        SearchActionOutcome,
        SearchActivationContext,
        SearchMatch,
    } from '@/app/api/search/queries';
    import { fileSearchItem, knowledgeMatchParts, useSearchApi } from '@/app/api/search/queries';
    import { Button } from '@/components/ui/button';
    import { EmptyState } from '@/components/ui/empty-state';
    import {
        ResultItem,
        ResultPanel,
        type ResultPanelShortcut,
        type ResultPanelState,
        ResultShortcut,
    } from '@/components/ui/result-panel';
    import { RESULT_COMPACT_ROW_HEIGHT } from '@/components/ui/result-panel/layout';
    import { useConfirm } from '@/composables/useConfirm';
    import { useScrollFade } from '@/composables/useScrollFade';
    import { t } from '@/i18n';
    import { useSettingsStore } from '@/stores/settings';
    import { formatShortcutForDisplay } from '@/utils/shortcuts';
    import IconArrowLeft from '~icons/lucide/arrow-left';

    import type { FilePickerContext } from '../SearchBar/types';
    import { resolveAutocompleteCompletion } from '../SearchBar/utils/autocomplete';
    import { useKnowledgeReader } from './composables/useKnowledgeReader';
    import { useQuickSearchLogic } from './composables/useQuickSearchLogic';
    import { beginKnowledgeConfirm } from './knowledgeKeyboard';
    import KnowledgeNoteDialog from './KnowledgeNoteDialog.vue';

    defineOptions({
        name: 'QuickSearchPanel',
    });

    interface Props {
        open: boolean;
        searchQuery: string;
        enabled?: boolean;
        handoff?: boolean;
        referenceMode?: boolean;
        maxHeight?: number;
        compact?: boolean;
        getActivationContext?: () => Partial<
            Omit<SearchActivationContext, 'query' | 'epoch' | 'intent' | 'signal'>
        >;
    }

    const props = withDefaults(defineProps<Props>(), {
        enabled: true,
        handoff: false,
        referenceMode: false,
        maxHeight: undefined,
        compact: false,
        getActivationContext: undefined,
    });

    const emit = defineEmits<{
        actionOutcome: [outcome: SearchActionOutcome];
        blankClick: [];
        'update:open': [value: boolean];
        reference: [index: number];
        knowledgeReference: [item: KnowledgeReadResult];
        referenceStateChange: [context: FilePickerContext | null];
        contentResize: [];
    }>();
    const panel = ref<InstanceType<typeof ResultPanel>>();

    const settingsStore = useSettingsStore();

    const quickSearchLogic = useQuickSearchLogic({
        open: toRef(props, 'open'),
        searchQuery: toRef(props, 'searchQuery'),
        enabled: toRef(props, 'enabled'),
        handoff: toRef(props, 'handoff'),
        referenceMode: toRef(props, 'referenceMode'),
        compact: toRef(props, 'compact'),
        maxHeight: toRef(props, 'maxHeight'),
        emitOpenUpdate: (value) => emit('update:open', value),
        getActivationContext: () => props.getActivationContext?.() ?? {},
        onActionOutcome: (outcome) => emit('actionOutcome', outcome),
    });

    const {
        items: results,
        searchState,
        highlightedIndex,
        itemRefs,
        viewportHeight,
        viewportPadding,
        gridStyle,
        moveSelection: moveResultSelection,
        iconMap,
        imagePreviewMap,
        isImageItem,
        handleScroll,
        handleWheel,
        isContextMenuOpen,
        getNameSegments,
        handleItemClick,
        handleContextMenu: openFileContextMenu,
        openContextMenuForItem: openFileContextMenuForItem,
        openContextMenuForHighlightedItem: openFileContextMenuForHighlightedItem,
        open: openPanel,
        close: closePanel,
        settleInteraction,
        getHighlightedItem,
        getReferenceCandidate,
        openHighlightedItem: openHighlightedResult,
        triggerSearch,
        refreshResults,
        rememberSelection,
        goToPage,
        goToNextPage,
        goToPreviousPage,
        currentPage,
        totalResults,
        isLoadingMore,
        viewMode,
        toggleViewMode,
    } = quickSearchLogic;

    const scrollRef = quickSearchLogic.scrollRef;
    const searchApi = useSearchApi();
    const hasKnowledgeResults = computed(() =>
        results.value.some((match) => match.result.kind === 'knowledge')
    );
    const selectedKnowledge = computed(() => {
        if (!props.open || !props.enabled || props.handoff || searchState.value !== 'ready')
            return null;
        const match = getHighlightedItem();
        return match?.result.kind === 'knowledge' && !match.result.disabled
            ? (match as SearchMatch<KnowledgeSearchResult>)
            : null;
    });
    const {
        reader: knowledgeReader,
        body: knowledgeBody,
        item: knowledgePreview,
        expanded: readerExpanded,
        visible: readerVisible,
        width: readerWidth,
        height: readerHeight,
        transition: readerTransition,
        loading: readerLoading,
        acting: readerActing,
        error: readerError,
        expand: expandKnowledgePreview,
        close: closeKnowledgePreview,
        retry: retryKnowledgeRead,
        applyNote: applyKnowledgeNote,
        requestRestore: requestKnowledgeRestore,
        applyRestore: applyKnowledgeRestore,
        cancelRestore: cancelKnowledgeRestore,
        forget: forgetKnowledgeRead,
        reference: referenceKnowledgePreview,
        openSource: openKnowledgeSource,
    } = useKnowledgeReader({
        panel,
        selected: selectedKnowledge,
        query: toRef(props, 'searchQuery'),
        viewportHeight,
        viewport: scrollRef,
        search: searchApi,
        draftContext: () => props.getActivationContext?.(),
        reference: (item) => emit('knowledgeReference', item),
        contentResize: () => emit('contentResize'),
    });
    const { scrollFadeStyle: knowledgeBodyFadeStyle } = useScrollFade(knowledgeBody);

    function moveSelection(direction: 'up' | 'down' | 'left' | 'right') {
        const moved = moveResultSelection(direction);
        // A row the user reached by hand ends whatever claim the last write had on the reader.
        if (moved) cancelKnowledgeRestore();
        return moved;
    }

    function collapseToDefault() {
        quickSearchLogic.collapseToDefault();
        cancelKnowledgeRestore();
    }

    // Closing, disabling or handing the surface over is the user leaving the reply for good.
    watch(
        [() => props.open, () => props.enabled, () => props.handoff],
        () => cancelKnowledgeRestore(),
        { flush: 'sync' }
    );

    const noteDialog = ref<InstanceType<typeof KnowledgeNoteDialog>>();
    const noteOpen = ref(false);
    const noteTarget = ref<{ itemId: string; note: string; expectedNote: string | null } | null>(
        null
    );
    const knowledgeDeleting = ref(false);
    const knowledgeDeleteFailedOn = ref<string | null>(null);
    // A failure belongs to the reply it happened on; another row must not show or retry it.
    const knowledgeDeleteFailed = computed(
        () =>
            !!knowledgeDeleteFailedOn.value &&
            knowledgePreview.value?.id === knowledgeDeleteFailedOn.value
    );
    let noteReturnFocus: HTMLElement | null = null;
    // The note editor's own answer receipts, unrelated to any delete in flight.
    let noteSessionEpoch = 0;
    // A delete owns its identity: it is neither cancelled by an editor close nor by a later row.
    let deleteSeq = 0;
    let deletePending: number | null = null;
    let deleteAlive = true;
    // Every visit to a row is one consent, so leaving and returning cannot reuse it.
    const selectionVisit = ref({ id: '', visit: 0 });
    let selectionVisits = 0;
    const { confirm: confirmKnowledgeDelete } = useConfirm();

    watch(
        selectedKnowledge,
        (match) => {
            selectionVisits += 1;
            selectionVisit.value = { id: match?.result.id ?? '', visit: selectionVisits };
        },
        { immediate: true, flush: 'sync' }
    );

    // An abandoned panel is not a target for a late storage answer.
    onBeforeUnmount(() => {
        noteSessionEpoch += 1;
        deleteAlive = false;
    });

    function releaseDelete(op: number) {
        if (deletePending !== op) return;
        deletePending = null;
        if (deleteAlive) knowledgeDeleting.value = false;
    }

    function stillConsented(consent: { id: string; query: string; visit: number }) {
        return (
            deleteAlive &&
            props.open &&
            props.enabled &&
            props.searchQuery === consent.query &&
            selectionVisit.value.visit === consent.visit &&
            knowledgePreview.value?.id === consent.id
        );
    }

    function restoreNoteFocus() {
        const target = noteReturnFocus?.isConnected ? noteReturnFocus : knowledgeReader.value;
        target?.focus({ preventScroll: true });
        noteReturnFocus = null;
    }

    function openKnowledgeNote(returnTarget?: EventTarget | null) {
        const item = knowledgePreview.value;
        if (!item) return;
        const active =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const focused = active?.closest('[data-search-knowledge-reader]') ? active : null;
        const clicked =
            returnTarget instanceof HTMLElement && returnTarget.isConnected ? returnTarget : null;
        noteReturnFocus = focused ?? clicked;
        noteTarget.value = {
            itemId: item.id,
            note: item.note ?? '',
            expectedNote: item.note,
        };
        noteOpen.value = true;
    }

    function closeKnowledgeNote() {
        noteSessionEpoch += 1;
        noteOpen.value = false;
        noteTarget.value = null;
        restoreNoteFocus();
    }

    async function handleNoteSaved(item: KnowledgeReadResult) {
        applyKnowledgeNote(item);
        closeKnowledgeNote();
        // This write holds its own receipt, so a later round can neither spend it nor be spent by it.
        const restore = requestKnowledgeRestore(item.id);
        await refreshResults();
        applyKnowledgeRestore(restore);
    }

    async function handleNoteUnavailable(id: string) {
        forgetKnowledgeRead(id);
        await refreshResults();
    }

    async function handleNoteReload(input: { id: string; request: string }) {
        const epoch = noteSessionEpoch;
        let stored: KnowledgeReadResult | null;
        try {
            stored = await searchApi.readKnowledge(input.id);
        } catch {
            if (epoch === noteSessionEpoch) noteDialog.value?.reloadFailed(input.request);
            return;
        }
        if (epoch !== noteSessionEpoch) return;
        if (stored) applyKnowledgeNote(stored);
        noteDialog.value?.rearm(
            stored
                ? { itemId: input.id, note: stored.note ?? '', expectedNote: stored.note }
                : null,
            input.request
        );
    }

    async function deleteKnowledgeItem() {
        const item = knowledgePreview.value;
        if (!item || knowledgeDeleting.value) return;
        const id = item.id;
        const consent = { id, query: props.searchQuery, visit: selectionVisit.value.visit };
        const op = ++deleteSeq;
        deletePending = op;
        knowledgeDeleting.value = true;
        const label = item.title.trim() || item.openUrl;
        const endKnowledgeConfirm = beginKnowledgeConfirm();
        let agreed: boolean;
        try {
            agreed = await confirmKnowledgeDelete({
                title: t('search.results.knowledgeDeleteTitle'),
                // The frozen target is named in the confirm: "this one", not the row open now.
                message: `${label}\n${t('search.results.knowledgeDeleteConfirm')}`,
                confirmText: t('common.delete'),
                cancelText: t('common.cancel'),
                type: 'danger',
            });
        } finally {
            endKnowledgeConfirm();
        }
        // Leaving the row and coming back is another visit, so the old agreement is spent.
        if (!agreed || !stillConsented(consent)) {
            releaseDelete(op);
            return;
        }
        try {
            await searchApi.removeKnowledge(id);
            if (knowledgeDeleteFailedOn.value === id) knowledgeDeleteFailedOn.value = null;
            forgetKnowledgeRead(id);
            // The storage changed, so the cached answer goes; the row the user reached stays.
            if (deleteAlive) await refreshResults();
        } catch {
            if (deleteAlive) knowledgeDeleteFailedOn.value = id;
        } finally {
            releaseDelete(op);
        }
    }

    const knowledgePreviewBody = computed(() =>
        knowledgeMatchParts(knowledgePreview.value?.body ?? null, knowledgePreview.value?.match)
    );
    const knowledgePreviewNote = computed(() =>
        knowledgeMatchParts(
            knowledgePreview.value?.note ?? null,
            knowledgePreview.value?.match,
            'note'
        )
    );

    function getResultIcon(match: SearchMatch) {
        const file = fileSearchItem(match.result);
        return file
            ? isImageItem(file)
                ? imagePreviewMap.value[file.path]
                : iconMap.value[file.path]
            : match.result.iconSrc;
    }
    const listId = `file-picker-${useId()}`;
    const activeItemId = computed(() =>
        highlightedIndex.value >= 0 ? `${listId}-${highlightedIndex.value}` : undefined
    );
    const completion = computed(() => {
        if (!props.open || !props.enabled || searchState.value !== 'ready') return null;
        const target = resolveAutocompleteCompletion(
            props.searchQuery.trim(),
            results.value,
            highlightedIndex.value,
            (match) => match.result.label,
            results.value.length === totalResults.value
        );
        return target && getReferenceCandidate(target.index)
            ? { ...target, query: props.searchQuery.trim() }
            : null;
    });
    watch(
        [() => props.open, activeItemId, completion],
        () => {
            emit(
                'referenceStateChange',
                props.open
                    ? { listId, activeItemId: activeItemId.value, completion: completion.value }
                    : null
            );
        },
        { immediate: true }
    );
    onBeforeUnmount(() => emit('referenceStateChange', null));

    async function openHighlightedItem() {
        const index = highlightedIndex.value;
        if (
            index >= 0 &&
            results.value[index]?.result.kind === 'knowledge' &&
            searchState.value === 'ready'
        ) {
            await expandKnowledgePreview();
            return;
        }
        await openHighlightedResult();
    }

    function handleResultClick(index: number) {
        if (searchState.value !== 'ready') return;
        if (results.value[index]?.result.kind === 'knowledge') {
            if (highlightedIndex.value !== index) cancelKnowledgeRestore();
            highlightedIndex.value = index;
            rememberSelection();
            return;
        }
        if (props.referenceMode) {
            if (getReferenceCandidate(index)) emit('reference', index);
            return;
        }
        const before = highlightedIndex.value;
        void handleItemClick(index);
        // A click that moved the row is a reading decision, so the write loses its reopen claim.
        if (highlightedIndex.value !== before) cancelKnowledgeRestore();
    }

    function handleRowContextMenu(event: MouseEvent, index: number) {
        // A menu the user really opened on a file row is a choice, even on the row already lit.
        if (openFileContextMenu(event, index)) cancelKnowledgeRestore();
    }

    function openContextMenuForItem(index: number) {
        if (openFileContextMenuForItem(index)) cancelKnowledgeRestore();
    }

    function openContextMenuForHighlightedItem() {
        if (openFileContextMenuForHighlightedItem()) cancelKnowledgeRestore();
    }

    function assignScrollRef(element: HTMLElement | null) {
        scrollRef.value = element;
    }

    function assignKnowledgeReader(element: Element | ComponentPublicInstance | null) {
        knowledgeReader.value = element instanceof HTMLElement ? element : null;
    }

    function assignKnowledgeBody(element: Element | ComponentPublicInstance | null) {
        knowledgeBody.value = element instanceof HTMLElement ? element : null;
    }

    function assignItemRef(element: Element | ComponentPublicInstance | null, index: number) {
        const component = element as
            | (ComponentPublicInstance & { triggerElement?: HTMLElement | null })
            | null;
        const dom =
            element instanceof Element ? element : (component?.triggerElement ?? component?.$el);
        if (dom instanceof HTMLElement) itemRefs.value[index] = dom;
    }

    function handleBlankSurfaceClick() {
        emit('blankClick');
    }

    const panelState = computed<ResultPanelState | null>(() => {
        if (results.value.length) return null;
        if (searchState.value === 'loading')
            return { kind: 'loading', message: t('search.results.fileLoading') };
        if (searchState.value === 'ready')
            return { kind: 'empty', message: t('search.results.fileEmpty') };
        if (searchState.value === 'error')
            return { kind: 'error', message: t('search.results.fileError') };
        return null;
    });
    const statusGroups = computed(() => {
        if (!results.value.length) return [];
        const total = totalResults.value;
        const totalPages = Math.max(1, Math.ceil(total / 60));
        const totalLabel = t('quickSearch.status.total', { total });
        if (totalPages === 1) return [totalLabel];
        const currentPageNum =
            highlightedIndex.value >= 0
                ? Math.floor(highlightedIndex.value / 60) + 1
                : currentPage.value + 1;
        return [t('quickSearch.status.page', { current: currentPageNum, totalPages }), totalLabel];
    });
    const shortcuts = computed<ResultPanelShortcut[]>(() => {
        if (!results.value.length) return [];
        if (readerExpanded.value)
            return [
                { keys: ['Enter'], label: t('search.results.openSource') },
                { keys: ['Tab'], label: t('search.results.reference') },
                { keys: ['Esc'], label: t('search.results.back') },
            ];
        if (props.referenceMode) {
            const items: ResultPanelShortcut[] = [
                {
                    keys: highlightedIndex.value < 0 ? ['↓'] : ['↑', '↓'],
                    label: t('search.results.navigate'),
                },
            ];
            if (highlightedIndex.value >= 0) {
                const selected = results.value[highlightedIndex.value]?.result;
                items.push(
                    selected?.kind === 'knowledge'
                        ? { keys: ['Enter'], label: t('search.results.read') }
                        : {
                              keys: ['Enter', 'Tab'],
                              separator: '/',
                              label: t('search.results.reference'),
                          }
                );
                if (selected?.kind === 'knowledge')
                    items.push({ keys: ['Tab'], label: t('search.results.reference') });
            }
            items.push({ keys: ['Esc'], label: t('search.results.close') });
            return items;
        }
        if (highlightedIndex.value < 0) {
            return [{ keys: ['↓'], label: t('search.results.navigate') }];
        }
        const selected = results.value[highlightedIndex.value]?.result;
        const hints: ResultPanelShortcut[] = [
            { keys: ['↑', '↓'], label: t('search.results.navigate') },
            {
                keys: ['Enter'],
                label:
                    selected?.kind === 'knowledge'
                        ? t('search.results.read')
                        : t('search.results.open'),
            },
        ];
        if (
            results.value[highlightedIndex.value]?.result.completionAction?.kind ===
                'file.reference' ||
            selected?.kind === 'knowledge'
        )
            hints.push({ keys: ['Tab'], label: t('search.results.reference') });
        hints.push({ keys: ['Esc'], label: t('search.results.back') });
        return hints;
    });
    const viewToggleLabel = computed(() => {
        return viewMode.value === 'grid'
            ? t('quickSearch.view.switchToList')
            : t('quickSearch.view.switchToGrid');
    });
    const viewToggleKeys = computed(() => {
        const shortcut = settingsStore.searchKeybindings['search.quickSearch.toggleView'];
        return shortcut ? formatShortcutForDisplay(shortcut).split('+') : [];
    });

    /** A close through this handle may land before the parent prop, so the claim goes first. */
    function closeFromHost() {
        cancelKnowledgeRestore();
        closePanel();
    }

    defineExpose({
        getContentHeight: () => panel.value?.getContentHeight() ?? 0,
        open: openPanel,
        close: closeFromHost,
        settleInteraction,
        moveSelection,
        getHighlightedItem,
        getReferenceCandidate,
        openHighlightedItem,
        triggerSearch,
        goToPage,
        goToNextPage,
        goToPreviousPage,
        openContextMenuForItem,
        openContextMenuForHighlightedItem,
        toggleViewMode,
        collapseToDefault,
        isContextMenuOpen,
        closeContextMenu: quickSearchLogic.closeContextMenu,
    });
</script>

<style scoped src="./style.css"></style>
