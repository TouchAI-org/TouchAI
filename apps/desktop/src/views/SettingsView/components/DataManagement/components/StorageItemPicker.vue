<script setup lang="ts">
    import EmptyState from '@components/EmptyState.vue';
    import { Button } from '@components/ui/button';
    import CheckboxOption from '@components/ui/checkbox/CheckboxOption.vue';
    import { ScrollArea, ScrollAreaViewport } from '@components/ui/scroll-area';
    import { SearchField } from '@components/ui/search-field';
    import { Virtualizer, type VirtualizerHandle } from 'virtua/vue';
    import { computed, nextTick, onUnmounted, ref, shallowRef, watch } from 'vue';

    import {
        type StorageCategory,
        type StorageCategoryPart,
        type StorageItem,
        type StorageItemPeriod,
        type StorageItemsPage,
        type StorageItemsQuery,
    } from '@/app/api/settings/storage';
    import { getLocale, t } from '@/i18n';

    import {
        itemChecked,
        itemCovered,
        type ItemSelection,
        measureSelection,
    } from './storageItemSelection';

    const props = defineProps<{
        category: StorageCategory;
        part: StorageCategoryPart;
        value: ItemSelection;
        formatBytes: (bytes: number) => string;
        disabled: boolean;
        suspended?: boolean;
        period?: StorageItemPeriod;
        consequence?: string;
        loadItems: (query: StorageItemsQuery) => Promise<StorageItemsPage>;
    }>();
    const emit = defineEmits<{
        change: [selection: ItemSelection];
        blocked: [part: StorageCategoryPart, value: boolean];
    }>();
    const PAGE_SIZE = 50;
    const MAX_PAGES = 6;
    const MAX_ITEMS = 100_000;
    const pages = shallowRef(new Map<number, StorageItem[]>());
    const total = ref(0);
    const scopeTotal = ref(props.value.count);
    const scopeBytes = ref(props.value.bytes);
    const search = ref('');
    const appliedSearch = ref('');
    const busy = ref(false);
    const pendingSearch = ref(false);
    const failed = ref(false);
    const scrollViewport = ref<InstanceType<typeof ScrollAreaViewport>>();
    const viewport = computed(() => scrollViewport.value?.viewportElement);
    const virtualizer = ref<VirtualizerHandle>();
    const visibleIndex = ref(0);
    const focusIndex = ref<number>();
    let generation = 0;
    let disposed = false;
    let active = false;
    let refreshSelection = false;
    let snapshot: string | undefined;
    let pendingFocus: number | undefined;
    let queued: { offset: number; generation: number } | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame: number | undefined;
    const formatter = computed(() => new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium' }));
    const numberFormatter = computed(() => new Intl.NumberFormat(getLocale()));
    const date = (item: StorageItem) => formatter.value.format(item.modifiedAt * 1000);
    const locked = computed(
        () => props.disabled || props.suspended || busy.value || pendingSearch.value || failed.value
    );
    const showControls = computed(
        () =>
            scopeTotal.value > 0 ||
            busy.value ||
            pendingSearch.value ||
            !!search.value ||
            !!props.period ||
            !!props.suspended
    );
    watch(
        () => locked.value || busy.value,
        (value) => emit('blocked', props.part, value),
        { immediate: true }
    );
    const virtual = computed(() => total.value > PAGE_SIZE);
    const rows = computed(() => {
        const values = new Array<StorageItem | undefined>(total.value);
        for (const [offset, items] of pages.value) {
            items.forEach((item, index) => {
                values[offset + index] = item;
            });
        }
        return values;
    });
    const hasUnloaded = computed(() => {
        let loaded = 0;
        for (const items of pages.value.values()) loaded += items.length;
        return loaded < total.value;
    });
    const selectionLabel = computed(() =>
        (props.value.all ||
            props.value.unused ||
            props.value.items.length > 0 ||
            props.value.periods.length > 0) &&
        props.value.count > 0
            ? t('settings.storage.items.selectedCount', {
                  count: numberFormatter.value.format(props.value.count),
                  size: props.formatBytes(props.value.bytes).replace(/\s+(?=[A-Z]+$)/, ''),
              })
            : t('settings.storage.items.totalCount', {
                  count: numberFormatter.value.format(total.value),
              })
    );

    function publish(value: ItemSelection) {
        const measured = measureSelection(value, scopeTotal.value, scopeBytes.value);
        emit(
            'change',
            measured.count === 0
                ? { all: false, items: [], excluded: [], periods: [], bytes: 0, count: 0 }
                : measured
        );
    }
    function chooseItem(item: StorageItem, checked: boolean | 'indeterminate') {
        if (locked.value) return;
        const covered = itemCovered(props.value, item);
        publish({
            ...props.value,
            items: [
                ...props.value.items.filter((entry) => entry.id !== item.id),
                ...(!covered && checked === true ? [item] : []),
            ],
            excluded: [
                ...props.value.excluded.filter((entry) => entry.id !== item.id),
                ...(covered && checked !== true ? [item] : []),
            ],
        });
    }
    function remember(offset: number, items: StorageItem[]) {
        const next = new Map(pages.value);
        next.set(offset, items);
        while (next.size > MAX_PAGES) {
            const removable = [...next.keys()].filter(
                (key) =>
                    key !== offset &&
                    (focusIndex.value === undefined ||
                        key !== Math.floor(focusIndex.value / PAGE_SIZE) * PAGE_SIZE)
            );
            const furthest = removable.sort(
                (first, second) =>
                    Math.abs(second - visibleIndex.value) - Math.abs(first - visibleIndex.value)
            )[0];
            if (furthest === undefined) break;
            next.delete(furthest);
        }
        pages.value = next;
    }
    function validatePage(page: StorageItemsPage, offset: number) {
        if (
            !Number.isSafeInteger(page.total) ||
            page.total < 0 ||
            page.total > MAX_ITEMS ||
            page.items.length > PAGE_SIZE ||
            page.items.length !== Math.min(PAGE_SIZE, Math.max(0, page.total - offset))
        )
            throw new Error('storage_scan_incomplete');
    }
    async function requestPage(offset: number) {
        if (disposed || props.suspended || pages.value.has(offset)) return;
        if (active) {
            queued = { offset, generation };
            return;
        }
        active = true;
        busy.value = true;
        const current = generation;
        try {
            const query: StorageItemsQuery = {
                category: props.category,
                part: props.part,
                period: props.period,
                search: appliedSearch.value || undefined,
                offset,
                newestFirst: props.category === 'database' || props.category === 'logs',
            };
            let page = await props.loadItems(query);
            if (disposed || current !== generation) return;
            validatePage(page, offset);
            if (snapshot && page.snapshot && snapshot !== page.snapshot) {
                pages.value = new Map();
                refreshSelection = true;
            }
            const trackedIds = refreshSelection
                ? [...props.value.items, ...props.value.excluded].map((item) => item.id)
                : [];
            let scope = page;
            if (refreshSelection && (query.search || trackedIds.length)) {
                scope = await props.loadItems({
                    ...query,
                    offset: 0,
                    search: undefined,
                    ...(trackedIds.length ? { trackedIds } : {}),
                });
                if (disposed || current !== generation) return;
                validatePage(scope, 0);
                if (page.snapshot !== scope.snapshot || (trackedIds.length && !scope.trackedItems))
                    throw new Error('storage_scan_incomplete');
            }
            if (page.total > 0 && offset >= page.total) {
                const first =
                    !query.search && scope !== page
                        ? scope
                        : await props.loadItems({ ...query, offset: 0 });
                if (disposed || current !== generation) return;
                validatePage(first, 0);
                if (page.snapshot !== first.snapshot) throw new Error('storage_scan_incomplete');
                page = first;
                offset = 0;
                visibleIndex.value = 0;
                focusIndex.value = undefined;
                pendingFocus = undefined;
                if (viewport.value) viewport.value.scrollTop = 0;
            }
            snapshot = page.snapshot;
            total.value = page.total;
            if (refreshSelection || !query.search) {
                scopeTotal.value = scope.total;
                scopeBytes.value = scope.totalBytes;
            }
            remember(offset, page.items);
            void focusRequested();
            if (
                refreshSelection &&
                (props.value.all ||
                    props.value.unused ||
                    props.value.items.length > 0 ||
                    props.value.periods.length > 0)
            ) {
                const refreshed: ItemSelection = {
                    ...props.value,
                    ...(props.value.unused
                        ? {
                              unused: {
                                  count: scope.unusedTotal ?? 0,
                                  bytes: scope.unusedBytes ?? 0,
                              },
                          }
                        : {}),
                    unusedCount: scope.unusedTotal ?? 0,
                    periods: props.value.periods.map((period) =>
                        props.period &&
                        period.start === props.period.start &&
                        period.end === props.period.end
                            ? { ...period, total: scope.total, bytes: scope.totalBytes }
                            : period
                    ),
                };
                if (trackedIds.length && scope.trackedItems) {
                    const tracked = new Map(scope.trackedItems.map((item) => [item.id, item]));
                    refreshed.items = refreshed.items.flatMap((item) => tracked.get(item.id) ?? []);
                    refreshed.excluded = refreshed.excluded.flatMap(
                        (item) => tracked.get(item.id) ?? []
                    );
                    refreshed.items = refreshed.items.filter(
                        (item) => !itemCovered(refreshed, item)
                    );
                }
                publish(refreshed);
            }
            refreshSelection = false;
        } catch {
            if (!disposed && current === generation) {
                failed.value = true;
            }
        } finally {
            active = false;
            if (!disposed) busy.value = false;
            const pending = queued;
            queued = undefined;
            if (!disposed && pending?.generation === generation && !failed.value)
                void requestPage(pending.offset);
            else if (!disposed && current === generation && !failed.value) scheduleVisible();
        }
    }
    function reset(refresh = false) {
        refreshSelection ||= refresh;
        generation++;
        queued = undefined;
        pages.value = new Map();
        total.value = 0;
        visibleIndex.value = 0;
        focusIndex.value = undefined;
        pendingFocus = undefined;
        failed.value = false;
        if (viewport.value) viewport.value.scrollTop = 0;
        if (!props.suspended) void requestPage(0);
    }
    function ensureVisible() {
        frame = undefined;
        if (locked.value || disposed || !total.value || !virtualizer.value) return;
        const list = virtualizer.value;
        const first = list.findItemIndex(list.scrollOffset);
        const last = Math.min(
            total.value - 1,
            list.findItemIndex(list.scrollOffset + list.viewportSize) + 5
        );
        visibleIndex.value = first;
        for (
            let offset = Math.floor(first / PAGE_SIZE) * PAGE_SIZE;
            offset <= last;
            offset += PAGE_SIZE
        ) {
            if (!pages.value.has(offset)) {
                void requestPage(offset);
                return;
            }
        }
    }
    function scheduleVisible() {
        if (frame === undefined) frame = requestAnimationFrame(ensureVisible);
    }
    async function loadMore() {
        let offset = Math.floor(visibleIndex.value / PAGE_SIZE) * PAGE_SIZE;
        while (offset < total.value && pages.value.has(offset)) offset += PAGE_SIZE;
        if (offset >= total.value || busy.value) return;
        await requestPage(offset);
        await nextTick();
        virtualizer.value?.scrollToIndex(Math.min(offset, Math.max(0, total.value - 1)), {
            align: 'start',
        });
    }
    async function navigate(event: KeyboardEvent) {
        const row = (event.target as HTMLElement).closest<HTMLElement>('[data-item-index]');
        if (!row || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const current = Number(row.dataset.itemIndex);
        const index = Math.max(
            0,
            Math.min(
                total.value - 1,
                event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? total.value - 1
                      : current + (event.key === 'ArrowDown' ? 1 : -1)
            )
        );
        focusIndex.value = index;
        pendingFocus = index;
        virtualizer.value?.scrollToIndex(index, { align: 'nearest' });
        await requestPage(Math.floor(index / PAGE_SIZE) * PAGE_SIZE);
        await focusRequested();
    }
    async function focusRequested() {
        await nextTick();
        if (disposed || pendingFocus === undefined) return;
        const checkbox = viewport.value?.querySelector<HTMLElement>(
            `[data-item-index="${pendingFocus}"] [role="checkbox"]`
        );
        if (checkbox) {
            focusIndex.value = pendingFocus;
            pendingFocus = undefined;
            checkbox.focus();
        }
    }
    function retainFocus(event: FocusEvent) {
        const row = (event.target as HTMLElement).closest<HTMLElement>('[data-item-index]');
        focusIndex.value = row ? Number(row.dataset.itemIndex) : undefined;
    }
    watch(
        [
            () => props.category,
            () => props.part,
            () => props.period?.start,
            () => props.period?.end,
            () => props.suspended,
        ],
        () => {
            search.value = '';
            clearTimeout(timer);
            appliedSearch.value = '';
            pendingSearch.value = false;
            reset();
        },
        { immediate: true }
    );
    watch(
        search,
        (value) => {
            clearTimeout(timer);
            if (props.suspended) return;
            pendingSearch.value = true;
            generation++;
            queued = undefined;
            timer = setTimeout(() => {
                pendingSearch.value = false;
                appliedSearch.value = value.trim();
                reset();
            }, 200);
        },
        { flush: 'sync' }
    );
    onUnmounted(() => {
        disposed = true;
        generation++;
        queued = undefined;
        clearTimeout(timer);
        if (frame !== undefined) cancelAnimationFrame(frame);
        pages.value.clear();
        emit('blocked', props.part, failed.value);
    });
</script>

<template>
    <div class="space-y-2 py-3" :aria-busy="busy" :data-testid="`storage-items-${part}`">
        <div v-if="showControls" class="flex items-center gap-2 px-4 pl-11">
            <div class="min-w-0 flex-1">
                <SearchField
                    v-model="search"
                    variant="filled"
                    :placeholder="t('common.searchPlaceholder')"
                    :aria-label="t('settings.storage.items.search')"
                    :disabled="disabled || suspended"
                    maxlength="128"
                    data-testid="storage-items-search"
                />
            </div>
            <slot name="controls" />
        </div>
        <div v-if="$slots.status" class="space-y-2 px-4 pl-11"><slot name="status" /></div>
        <EmptyState v-if="failed" :title="t('settings.storage.items.loadFailed')" size="compact">
            <template #actions>
                <Button
                    variant="outline-neutral"
                    data-testid="storage-items-retry"
                    @click="reset(true)"
                >
                    {{ t('common.retry') }}
                </Button>
            </template>
        </EmptyState>
        <template v-else-if="!suspended">
            <ScrollArea>
                <ScrollAreaViewport
                    ref="scrollViewport"
                    class="max-h-56"
                    :class="virtual ? 'h-56' : ''"
                    data-testid="storage-items-viewport"
                    @scroll.passive="scheduleVisible"
                    @keydown="navigate"
                    @focusin="retainFocus"
                    @focusout="focusIndex = undefined"
                >
                    <Virtualizer
                        v-if="virtual && viewport"
                        ref="virtualizer"
                        :data="rows"
                        :buffer-size="80"
                        :scroll-ref="viewport"
                        :keep-mounted="focusIndex === undefined ? [] : [focusIndex]"
                        @resize="scheduleVisible"
                    >
                        <template #default="{ item, index }">
                            <div :data-item-index="index">
                                <CheckboxOption
                                    v-if="item"
                                    :depth="1"
                                    :label="item.name"
                                    :description="date(item)"
                                    :trailing="formatBytes(item.bytes)"
                                    :checked="itemChecked(value, item)"
                                    :disabled="locked"
                                    :test-id="`storage-item-${item.id}`"
                                    @update:checked="chooseItem(item, $event)"
                                />
                                <div
                                    v-else
                                    class="flex h-10 items-center px-4 pl-11 text-caption text-muted-foreground"
                                    aria-hidden="true"
                                >
                                    {{ t('common.loading') }}
                                </div>
                            </div>
                        </template>
                    </Virtualizer>
                    <template v-else>
                        <template v-for="(item, index) in rows" :key="item?.id ?? index">
                            <CheckboxOption
                                v-if="item"
                                :depth="1"
                                :label="item.name"
                                :description="date(item)"
                                :trailing="formatBytes(item.bytes)"
                                :checked="itemChecked(value, item)"
                                :disabled="locked"
                                :test-id="`storage-item-${item.id}`"
                                @update:checked="chooseItem(item, $event)"
                            />
                        </template>
                    </template>
                    <div v-if="hasUnloaded" class="flex justify-center py-2">
                        <Button
                            variant="link"
                            size="sm"
                            class="h-auto px-3 py-0 text-caption font-normal text-muted-foreground"
                            data-testid="storage-items-more"
                            :disabled="locked || busy"
                            @click="loadMore"
                        >
                            {{ t('settings.storage.items.more') }}
                        </Button>
                    </div>
                </ScrollAreaViewport>
            </ScrollArea>
            <div
                v-if="total > 0"
                class="flex items-center justify-between gap-4 px-4 pl-11 text-caption text-muted-foreground"
            >
                <span class="shrink-0" data-testid="storage-items-count">
                    {{ selectionLabel }}
                </span>
                <span
                    v-if="consequence"
                    class="min-w-0 flex-1 text-right"
                    :data-testid="`storage-items-consequence-${part}`"
                >
                    {{ consequence }}
                </span>
            </div>
            <EmptyState
                v-if="!busy && total === 0"
                :title="t('settings.storage.items.empty')"
                size="compact"
            />
            <p
                v-if="busy && !pages.size"
                role="status"
                class="px-4 pb-2 pl-11 text-caption text-muted-foreground"
            >
                {{ t('settings.storage.scanning') }}
            </p>
        </template>
    </div>
</template>
