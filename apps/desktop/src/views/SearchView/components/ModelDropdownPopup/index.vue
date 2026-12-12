<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import EmptyState from '@components/EmptyState.vue';
    import ModelLogo from '@components/ModelLogo.vue';
    import {
        DropdownMenu,
        DropdownMenuContent,
        DropdownMenuItem,
        DropdownMenuTrigger,
    } from '@components/ui/dropdown-menu';
    import {
        clampReasoningLevel,
        DEFAULT_REASONING_LEVEL,
        SELECTABLE_REASONING_LEVELS,
        type SelectableReasoningLevel,
    } from '@touchai/models/contracts';
    import { FocusScope, SliderRange, SliderRoot, SliderThumb, SliderTrack } from 'reka-ui';
    import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import { useSearchWindowApi } from '@/app/api/windows/presentation';
    import { Button } from '@/components/ui/button';
    import { Input } from '@/components/ui/input';
    import { Keycap } from '@/components/ui/keycap';
    import { useAlert } from '@/composables/useAlert';
    import { type MessageKey, t } from '@/i18n';
    import {
        formatShortcutForDisplay,
        matchShortcut,
        normalizeLocalShortcutString,
    } from '@/utils/shortcuts';
    import BadgedLogo from '@/views/SettingsView/components/AiServices/components/BadgedLogo.vue';

    import type { ModelDropdownData, ModelDropdownItem } from '../../types';
    import {
        filterModelDropdownItems,
        type ModelDropdownSortKey,
        sortModelDropdownItems,
    } from '../../utils/modelSearch';

    defineOptions({ name: 'SearchModelDropdownOverlay' });
    const searchWindow = useSearchWindowApi();
    const alert = useAlert();

    const props = defineProps<{
        data: ModelDropdownData | null;
        onModelSelect?: (
            modelDbId: number,
            reasoningLevel?: SelectableReasoningLevel,
            close?: boolean
        ) => void | Promise<void>;
        onSearchQueryChange?: (query: string) => void | Promise<void>;
    }>();
    const emit = defineEmits<{ close: [] }>();
    const pickerRef = ref<HTMLElement | null>(null);
    const providerNavRef = ref<HTMLElement | null>(null);
    const modelListRef = ref<HTMLElement | null>(null);
    const searchInputRef = ref<InstanceType<typeof Input> | null>(null);
    const listId = useId();
    const localSearchQuery = ref(props.data?.searchQuery ?? '');
    const selectedProviderId = ref<number | null>(null);
    const sortKey = ref<ModelDropdownSortKey | null>(null);
    const sortAscending = ref(true);
    const highlightedIndex = ref(0);
    const reasoningDraftIndex = ref<number | null>(null);
    const navigationMode = ref<'pointer' | 'keyboard'>('pointer');
    const selecting = ref(false);
    const keyboardSliderInteraction = ref(false);
    let pointerSliderCommitted = false;
    let disposed = false;
    let pointerPosition: { x: number; y: number } | null = null;
    const sortOptions: Array<{ key: ModelDropdownSortKey; labelKey: MessageKey }> = [
        { key: 'name', labelKey: 'popup.modelDropdown.sort.name' },
        { key: 'vendor', labelKey: 'popup.modelDropdown.sort.vendor' },
        { key: 'provider', labelKey: 'popup.modelDropdown.sort.provider' },
    ];
    const allModels = computed(() => props.data?.models ?? []);
    const providers = computed(() => [
        ...new Map(
            allModels.value.map((model) => [
                model.providerId,
                {
                    id: model.providerId,
                    name: model.providerName,
                    logo: model.providerLogo ?? '',
                },
            ])
        ).values(),
    ]);
    const models = computed(() => {
        const searched = filterModelDropdownItems(allModels.value, localSearchQuery.value);
        const filtered =
            selectedProviderId.value === null
                ? searched
                : searched.filter((model) => model.providerId === selectedProviderId.value);
        return sortKey.value
            ? sortModelDropdownItems(filtered, sortKey.value, sortAscending.value)
            : filtered;
    });
    const highlightedModel = computed(() => models.value[highlightedIndex.value]);
    const reasoningLevels = computed(() => highlightedModel.value?.reasoningLevels ?? []);
    const selectedLevel = computed(() =>
        highlightedModel.value ? levelForModel(highlightedModel.value) : undefined
    );
    const selectedLevelIndex = computed(() =>
        Math.max(0, reasoningLevels.value.indexOf(selectedLevel.value ?? 'off'))
    );
    const visibleLevelIndex = computed(() =>
        Math.max(
            0,
            Math.min(
                reasoningDraftIndex.value ?? selectedLevelIndex.value,
                reasoningLevels.value.length - 1
            )
        )
    );
    const visibleLevel = computed(() => reasoningLevels.value[visibleLevelIndex.value]);
    const hasFilter = computed(() => Boolean(localSearchQuery.value.trim()));

    function levelText(level?: SelectableReasoningLevel) {
        return level ? t(`popup.modelDropdown.level.${level}`) : '';
    }

    function handlePointerMove(event: PointerEvent, index: number) {
        if (event.pointerType === 'touch') return;
        if (pointerPosition?.x === event.clientX && pointerPosition.y === event.clientY) return;
        pointerPosition = { x: event.clientX, y: event.clientY };
        navigationMode.value = 'pointer';
        highlightedIndex.value = index;
    }

    function isCurrent(model: ModelDropdownItem) {
        return (
            model.modelId === (props.data?.selectedModelId || props.data?.activeModelId) &&
            model.providerId === (props.data?.selectedProviderId ?? props.data?.activeProviderId)
        );
    }

    function levelForModel(model: ModelDropdownItem, requested?: SelectableReasoningLevel) {
        const levels = model.reasoningLevels ?? [];
        if (!levels.length) return undefined;
        const map = Object.fromEntries(
            SELECTABLE_REASONING_LEVELS.map((level) => [
                level,
                levels.includes(level) ? level : null,
            ])
        );
        return clampReasoningLevel(
            map,
            requested ??
                (isCurrent(model) ? props.data?.reasoningLevel : undefined) ??
                DEFAULT_REASONING_LEVEL
        );
    }

    function shortcutFor(index: number) {
        if (index > 8) return null;
        const shortcut = `Mod+${index + 1}`;
        const reserved = [...(props.data?.reservedShortcuts ?? []), props.data?.toggleShortcut];
        return reserved.some((value) => normalizeLocalShortcutString(value) === shortcut)
            ? null
            : shortcut;
    }

    async function handleSelect(
        model: ModelDropdownItem,
        level = levelForModel(model),
        close = true
    ) {
        if (selecting.value) return;
        selecting.value = true;
        try {
            if (!props.onModelSelect) throw new Error('Model selection callback is unavailable');
            if (!close) {
                await props.onModelSelect(model.id, level, false);
            } else if (level === undefined) {
                await props.onModelSelect(model.id);
            } else {
                await props.onModelSelect(model.id, level);
            }
            if (close) emit('close');
        } catch (error) {
            alert.error(t('popup.modelDropdown.actionFailed'));
            log.error('[SearchView] Failed to select model:', error);
        } finally {
            selecting.value = false;
        }
    }

    async function openSettingsFromEmptyState() {
        try {
            await searchWindow.openSettingsWindow();
            emit('close');
        } catch (error) {
            alert.error(t('popup.modelDropdown.actionFailed'));
            log.error('[SearchView] Failed to open model settings:', error);
        }
    }

    async function handleSearchInput(query: string) {
        localSearchQuery.value = query;
        highlightedIndex.value = 0;
        try {
            await props.onSearchQueryChange?.(query);
        } catch (error) {
            localSearchQuery.value = props.data?.searchQuery ?? '';
            alert.error(t('popup.modelDropdown.actionFailed'));
            log.error('[SearchView] Failed to search models:', error);
        }
    }

    function setSortKey(key: ModelDropdownSortKey) {
        sortKey.value = key;
    }

    function toggleSortDirection() {
        if (!sortKey.value) return;
        sortAscending.value = !sortAscending.value;
    }

    function setProviderFilter(providerId: number | null) {
        selectedProviderId.value = providerId;
        reasoningDraftIndex.value = null;
        resetHighlight();
        void scrollToHighlighted();
    }

    function handleProviderNavigation(event: KeyboardEvent) {
        const nav = providerNavRef.value;
        if (!nav) return;
        const buttons = [...nav.querySelectorAll<HTMLButtonElement>('[data-provider-index]')];
        const activeButton = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>(
            '[data-provider-index]'
        );
        if (!activeButton || !buttons.length) return;
        const activeIndex = buttons.indexOf(activeButton);
        const nextIndex =
            event.key === 'ArrowDown'
                ? (activeIndex + 1) % buttons.length
                : event.key === 'ArrowUp'
                  ? (activeIndex - 1 + buttons.length) % buttons.length
                  : event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? buttons.length - 1
                      : activeIndex;
        if (nextIndex === activeIndex) return;

        event.preventDefault();
        navigationMode.value = 'keyboard';
        const nextButton = buttons[nextIndex];
        const providerIndex = nextButton?.dataset.providerIndex;
        if (!nextButton || providerIndex === undefined) return;
        setProviderFilter(providerIndex === 'all' ? null : Number(providerIndex));
        void nextTick(() => nextButton.focus());
    }

    async function scrollToHighlighted(moveFocus = false) {
        await nextTick();
        if (disposed || !highlightedModel.value) return;
        const row = modelListRef.value?.querySelector<HTMLElement>(
            `[data-model-id="${highlightedModel.value.id}"]`
        );
        if (moveFocus) row?.focus({ preventScroll: true });
        row?.scrollIntoView({ block: 'nearest' });
    }

    function focusDepth() {
        pickerRef.value
            ?.querySelector<HTMLElement>('[data-reasoning-slider] [role="slider"]')
            ?.focus({ preventScroll: true });
    }

    function updateReasoningDraft(value: number[] | undefined) {
        if (value?.[0] !== undefined) reasoningDraftIndex.value = value[0];
    }

    function commitReasoningLevel(index = visibleLevelIndex.value) {
        const model = highlightedModel.value;
        const level = reasoningLevels.value[index];
        if (!model || !level) return;
        reasoningDraftIndex.value = null;
        keyboardSliderInteraction.value = false;
        void handleSelect(model, level);
    }

    function commitEffortLevel(level: SelectableReasoningLevel) {
        const index = reasoningLevels.value.indexOf(level);
        if (index >= 0) commitReasoningLevel(index);
    }

    function handleSliderKeyDownCapture(event: KeyboardEvent) {
        if (
            [
                'ArrowDown',
                'ArrowLeft',
                'ArrowRight',
                'ArrowUp',
                'End',
                'Home',
                'PageDown',
                'PageUp',
            ].includes(event.key)
        ) {
            keyboardSliderInteraction.value = true;
            navigationMode.value = 'keyboard';
        }
    }

    function handleSliderValueCommit(value: number[]) {
        if (keyboardSliderInteraction.value) return;
        pointerSliderCommitted = true;
        commitReasoningLevel(value[0]);
    }

    function handleSliderPointerDown() {
        keyboardSliderInteraction.value = false;
        pointerSliderCommitted = false;
        navigationMode.value = 'pointer';
    }

    function handleSliderPointerUp() {
        if (keyboardSliderInteraction.value) return;
        void nextTick(() => {
            if (!pointerSliderCommitted) commitReasoningLevel();
            pointerSliderCommitted = false;
        });
    }

    function handleSliderFocusOut(event: FocusEvent) {
        const slider = event.currentTarget as HTMLElement;
        if (slider.contains(event.relatedTarget as Node | null)) return;
        if (keyboardSliderInteraction.value && reasoningDraftIndex.value !== null) {
            commitReasoningLevel();
        }
    }

    function handleKeyDown(event: KeyboardEvent) {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === 'Escape' || matchShortcut(props.data?.toggleShortcut, event)) {
            event.preventDefault();
            emit('close');
            return;
        }
        if (selecting.value || (event.repeat && event.key === 'Enter')) return;
        const target = event.target instanceof Element ? event.target : document.activeElement;
        if (target?.closest('[data-provider-nav]') || target?.closest('[data-sort-trigger]'))
            return;
        const selectedDepth = target?.closest<HTMLElement>('[data-reasoning-level]')?.dataset
            .reasoningLevel as SelectableReasoningLevel | undefined;
        if (selectedDepth) {
            if (event.key === 'Enter') {
                event.preventDefault();
                commitEffortLevel(selectedDepth);
            }
            return;
        }
        if (target?.closest('[data-reasoning-slider]')) {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                commitReasoningLevel();
            }
            return;
        }
        const shortcutIndex = models.value.findIndex((_, index) =>
            matchShortcut(shortcutFor(index), event)
        );
        if (shortcutIndex !== -1) {
            event.preventDefault();
            if (!event.repeat) void handleSelect(models.value[shortcutIndex]!);
            return;
        }
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            navigationMode.value = 'keyboard';
            const delta = event.key === 'ArrowDown' ? 1 : -1;
            highlightedIndex.value = Math.max(
                0,
                Math.min(highlightedIndex.value + delta, models.value.length - 1)
            );
            void scrollToHighlighted(Boolean(target?.closest('[data-model-id]')));
        } else if (
            event.key === 'ArrowRight' &&
            reasoningLevels.value.length &&
            (!(target instanceof HTMLInputElement) || target.selectionStart === target.value.length)
        ) {
            event.preventDefault();
            focusDepth();
        } else if (event.key === 'ArrowLeft' && target?.closest('[data-model-id]')) {
            event.preventDefault();
            searchInputRef.value?.focus();
        } else if (event.key === 'Enter' && highlightedModel.value) {
            event.preventDefault();
            void handleSelect(highlightedModel.value);
        }
    }

    function resetHighlight() {
        const current = models.value.findIndex(isCurrent);
        highlightedIndex.value = Math.max(current, 0);
    }
    function handleOverlayShown() {
        resetHighlight();
        searchInputRef.value?.focus();
        void scrollToHighlighted();
    }
    watch(models, resetHighlight);
    watch(highlightedModel, () => {
        reasoningDraftIndex.value = null;
        keyboardSliderInteraction.value = false;
    });
    watch(
        () => props.data?.searchQuery,
        (value) => {
            if (value !== undefined) localSearchQuery.value = value;
        }
    );
    resetHighlight();
    onBeforeUnmount(() => {
        disposed = true;
    });
    defineExpose({ handleOverlayShown, handleKeyDown });
</script>

<template>
    <FocusScope as-child loop @mount-auto-focus.prevent @unmount-auto-focus.prevent>
        <div
            ref="pickerRef"
            data-model-dropdown-popover="true"
            :data-navigation-mode="navigationMode"
            data-search-controls="true"
            role="dialog"
            :aria-label="t('popup.modelDropdown.title')"
            class="model-dropdown-popover search-surface-elevated flex h-120 w-128 overflow-hidden text-text-primary"
            :style="{
                maxHeight: 'var(--search-overlay-max-height, 30rem)',
                maxWidth: 'var(--search-overlay-max-width, 32rem)',
            }"
            @keydown="handleKeyDown"
        >
            <nav
                ref="providerNavRef"
                data-provider-nav
                class="flex w-12 shrink-0 flex-col items-center gap-2 overflow-y-auto border-r border-border bg-surface-panel px-1.5 py-2"
                :aria-label="t('popup.modelDropdown.providers')"
                @keydown="handleProviderNavigation"
            >
                <Button
                    variant="filter"
                    size="icon"
                    data-provider-index="all"
                    :aria-label="t('popup.modelDropdown.allProviders')"
                    :title="t('popup.modelDropdown.allProviders')"
                    :aria-pressed="selectedProviderId === null"
                    :disabled="selecting"
                    @click="setProviderFilter(null)"
                >
                    <AppIcon name="grid-alt" class="size-5" />
                </Button>
                <Button
                    v-for="provider in providers"
                    :key="provider.id"
                    variant="filter"
                    size="icon"
                    class="rounded-full"
                    :data-provider-index="provider.id"
                    :aria-label="provider.name"
                    :title="provider.name"
                    :aria-pressed="selectedProviderId === provider.id"
                    :data-current="selectedProviderId === provider.id"
                    :disabled="selecting"
                    @click="setProviderFilter(provider.id)"
                >
                    <BadgedLogo :logo="provider.logo" :name="provider.name" />
                </Button>
            </nav>
            <div class="flex min-h-0 min-w-0 flex-1 flex-col">
                <header class="flex h-12 shrink-0 items-center gap-2 border-b border-border px-3">
                    <div
                        class="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-control-sm bg-surface-sunken px-3"
                    >
                        <AppIcon name="search" class="size-4 shrink-0 text-text-tertiary" />
                        <Input
                            ref="searchInputRef"
                            variant="inline"
                            type="search"
                            :model-value="localSearchQuery"
                            :placeholder="t('popup.modelDropdown.searchPlaceholder')"
                            :aria-label="t('popup.modelDropdown.searchPlaceholder')"
                            role="combobox"
                            aria-expanded="true"
                            aria-autocomplete="list"
                            :aria-controls="listId"
                            :aria-activedescendant="
                                highlightedModel ? `${listId}-${highlightedModel.id}` : undefined
                            "
                            class="min-w-0 flex-1 text-sm text-text-primary"
                            @update:model-value="handleSearchInput"
                        />
                    </div>
                    <DropdownMenu>
                        <DropdownMenuTrigger as-child>
                            <Button
                                variant="quiet"
                                size="icon-sm"
                                data-sort-trigger="true"
                                :aria-label="t('popup.modelDropdown.sortTitle')"
                                :title="t('popup.modelDropdown.sortTitle')"
                            >
                                <AppIcon name="sort" class="size-4" />
                            </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent
                            align="end"
                            data-search-controls="true"
                            class="min-w-44 p-1"
                        >
                            <DropdownMenuItem
                                v-for="option in sortOptions"
                                :key="option.key"
                                :data-sort-field="option.key"
                                class="px-2 py-1.5"
                                @select="setSortKey(option.key)"
                            >
                                <AppIcon
                                    name="check"
                                    class="size-3.5 shrink-0"
                                    :class="sortKey === option.key ? '' : 'invisible'"
                                />
                                {{ t(option.labelKey) }}
                            </DropdownMenuItem>
                            <div class="my-1 border-t border-border"></div>
                            <DropdownMenuItem
                                data-sort-direction="true"
                                :disabled="sortKey === null"
                                class="px-2 py-1.5"
                                @select="toggleSortDirection"
                            >
                                <AppIcon
                                    :name="sortAscending ? 'chevron-up' : 'chevron-down'"
                                    class="size-3.5 shrink-0"
                                />
                                {{
                                    t(
                                        sortAscending
                                            ? 'popup.modelDropdown.sort.ascending'
                                            : 'popup.modelDropdown.sort.descending'
                                    )
                                }}
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                </header>
                <div class="flex min-h-0 min-w-0 flex-1">
                    <div
                        :id="listId"
                        ref="modelListRef"
                        class="custom-scrollbar-thin min-h-0 overflow-y-auto p-2"
                        :class="
                            models.length
                                ? 'w-40 shrink-0 border-r border-border sm:w-64'
                                : 'flex-1'
                        "
                        role="listbox"
                        :aria-label="t('popup.modelDropdown.title')"
                    >
                        <Button
                            v-for="(model, index) in models"
                            :id="`${listId}-${model.id}`"
                            :key="model.id"
                            variant="picker"
                            layout="bare"
                            role="option"
                            class="model-dropdown-row"
                            :data-model-id="model.id"
                            :data-highlighted="index === highlightedIndex"
                            :aria-selected="isCurrent(model)"
                            :tabindex="index === highlightedIndex ? 0 : -1"
                            :title="`${model.name} · ${model.providerName}`"
                            :disabled="selecting"
                            @pointermove="handlePointerMove($event, index)"
                            @focus="highlightedIndex = index"
                            @click="handleSelect(model)"
                        >
                            <ModelLogo
                                :model-id="model.modelId"
                                :name="model.name"
                                size="sm"
                                class="hidden shrink-0 sm:block"
                            />
                            <span
                                class="min-w-0 flex-1 truncate text-left"
                                data-no-i18n="true"
                                translate="no"
                            >
                                {{ model.name }}
                            </span>
                            <span
                                v-if="
                                    model.modelId === data?.activeModelId &&
                                    model.providerId === data?.activeProviderId
                                "
                                :aria-label="t('common.default')"
                                :title="t('common.default')"
                                role="img"
                                class="inline-flex shrink-0 items-center justify-center text-2xs text-text-secondary"
                            >
                                <span class="size-1.5 rounded-full bg-text-secondary sm:hidden" />
                                <span
                                    class="hidden rounded-badge bg-surface-sunken px-1.5 py-0.5 whitespace-nowrap sm:inline"
                                >
                                    {{ t('common.default') }}
                                </span>
                            </span>
                            <AppIcon
                                v-if="isCurrent(model)"
                                name="check"
                                class="size-3.5 shrink-0 text-text-secondary"
                                :aria-label="t('common.current')"
                            />
                            <Keycap v-if="shortcutFor(index)" tone="subtle" class="shrink-0">
                                {{ formatShortcutForDisplay(shortcutFor(index)) }}
                            </Keycap>
                        </Button>
                        <EmptyState
                            v-if="models.length === 0"
                            :title="
                                t(
                                    hasFilter
                                        ? 'popup.modelDropdown.empty.noMatches'
                                        : 'popup.modelDropdown.empty.noModels'
                                )
                            "
                            :icon="hasFilter ? 'search' : 'database'"
                            size="compact"
                            class="h-full"
                        >
                            <template v-if="!hasFilter" #actions>
                                <Button
                                    variant="soft"
                                    size="sm"
                                    @click="openSettingsFromEmptyState"
                                >
                                    {{ t('popup.modelDropdown.settingsCenter') }}
                                </Button>
                            </template>
                        </EmptyState>
                    </div>
                    <aside
                        v-if="highlightedModel"
                        class="flex min-w-0 flex-1 flex-col justify-center gap-8 px-4 py-4"
                    >
                        <header class="flex min-w-0 items-center gap-2.5">
                            <ModelLogo
                                :model-id="highlightedModel.modelId"
                                :name="highlightedModel.name"
                                size="md"
                                bordered
                                class="shrink-0"
                            />
                            <div class="min-w-0">
                                <p
                                    class="truncate font-serif text-sm font-medium text-text-heading"
                                    data-no-i18n="true"
                                    translate="no"
                                >
                                    {{ highlightedModel.name }}
                                </p>
                                <p class="truncate text-xs text-text-tertiary">
                                    {{ highlightedModel.providerName }}
                                </p>
                            </div>
                        </header>
                        <div v-if="reasoningLevels.length > 1" class="min-w-0">
                            <div class="flex min-w-0 items-baseline justify-between gap-2">
                                <p class="text-compact font-medium text-text-secondary">
                                    {{ t('popup.modelDropdown.reasoning') }}
                                </p>
                                <p
                                    class="truncate font-serif text-sm font-medium text-text-heading"
                                    aria-live="polite"
                                    data-current-reasoning-level
                                >
                                    {{ levelText(visibleLevel) }}
                                </p>
                            </div>
                            <SliderRoot
                                :model-value="[visibleLevelIndex]"
                                :min="0"
                                :max="reasoningLevels.length - 1"
                                :step="1"
                                :disabled="selecting"
                                :aria-label="`${t('popup.modelDropdown.reasoning')} ${highlightedModel.name}`"
                                data-reasoning-slider
                                class="relative mt-4 flex h-6 w-full touch-none items-center select-none"
                                @update:model-value="updateReasoningDraft"
                                @value-commit="handleSliderValueCommit"
                                @pointerdown="handleSliderPointerDown"
                                @pointerup="handleSliderPointerUp"
                                @focusout="handleSliderFocusOut"
                                @keydown.capture="handleSliderKeyDownCapture"
                            >
                                <SliderTrack
                                    class="relative h-1.5 w-full grow overflow-hidden rounded-full bg-surface-track"
                                >
                                    <SliderRange
                                        class="absolute h-full rounded-full bg-text-heading"
                                    />
                                </SliderTrack>
                                <SliderThumb
                                    :aria-label="`${t('popup.modelDropdown.reasoning')} ${highlightedModel.name}`"
                                    :aria-valuetext="levelText(visibleLevel)"
                                    class="block size-4 rounded-full border border-border bg-surface-elevated shadow-control focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
                                />
                            </SliderRoot>
                            <div
                                class="mt-1 grid items-start"
                                :style="{
                                    gridTemplateColumns: `repeat(${reasoningLevels.length}, minmax(0, 1fr))`,
                                }"
                            >
                                <Button
                                    v-for="level in reasoningLevels"
                                    :key="level"
                                    variant="slider-step"
                                    layout="bare"
                                    :disabled="selecting"
                                    :data-reasoning-level="level"
                                    :aria-pressed="visibleLevel === level"
                                    :aria-label="`${levelText(level)} ${t('popup.modelDropdown.reasoning')} ${highlightedModel.name}`"
                                    @click="commitEffortLevel(level)"
                                >
                                    <span class="truncate">
                                        {{ t(`popup.modelDropdown.level.${level}`) }}
                                    </span>
                                </Button>
                            </div>
                        </div>
                        <div
                            v-else-if="reasoningLevels.length === 1"
                            class="flex min-w-0 items-center justify-between gap-2"
                        >
                            <p class="text-compact font-medium text-text-secondary">
                                {{ t('popup.modelDropdown.reasoning') }}
                            </p>
                            <p class="truncate font-serif text-sm text-text-heading">
                                {{ levelText(reasoningLevels[0]) }}
                            </p>
                        </div>
                        <p v-else class="text-compact text-text-tertiary">
                            {{ t('popup.modelDropdown.reasoningUnavailable') }}
                        </p>
                    </aside>
                </div>
            </div>
        </div>
    </FocusScope>
</template>
