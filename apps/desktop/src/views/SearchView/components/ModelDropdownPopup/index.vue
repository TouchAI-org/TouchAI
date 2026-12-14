<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import EmptyState from '@components/EmptyState.vue';
    import { useScrollFade } from '@composables/useScrollFade';
    import {
        clampReasoningLevel,
        DEFAULT_REASONING_LEVEL,
        type ModelSpeedMode,
        SELECTABLE_REASONING_LEVELS,
        type SelectableReasoningLevel,
    } from '@touchai/models/contracts';
    import { FocusScope } from 'reka-ui';
    import { computed, nextTick, ref, useId, watch } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import { useSearchWindowApi } from '@/app/api/windows/presentation';
    import { Button } from '@/components/ui/button';
    import { Keycap } from '@/components/ui/keycap';
    import PermissionModePicker from '@/components/ui/permission-mode-picker/PermissionModePicker.vue';
    import { SearchField } from '@/components/ui/search-field';
    import { useAlert } from '@/composables/useAlert';
    import type { ToolPermissionMode } from '@/config/permissions';
    import { t } from '@/i18n';
    import {
        formatShortcutForDisplay,
        isMacPlatform,
        matchShortcut,
        normalizeLocalShortcutString,
    } from '@/utils/shortcuts';
    import { providerLogos } from '@/views/SettingsView/utils/providerLogos';

    import type { ModelDropdownData, ModelDropdownItem } from '../../types';
    import { filterModelDropdownItems } from '../../utils/modelSearch';
    import ModelEffortRow from './ModelEffortRow.vue';

    defineOptions({ name: 'SearchModelDropdownOverlay' });
    const searchWindow = useSearchWindowApi();
    const alert = useAlert();
    const props = defineProps<{
        data: ModelDropdownData | null;
        onModelSelect?: (
            modelDbId: number,
            reasoningLevel?: SelectableReasoningLevel,
            close?: boolean,
            speedMode?: ModelSpeedMode
        ) => void | Promise<void>;
        onFavoritesChange?: (ids: number[]) => void | Promise<void>;
        onPermissionModeSelect?: (mode: ToolPermissionMode) => void | Promise<void>;
        onSearchQueryChange?: (query: string) => void | Promise<void>;
    }>();
    const emit = defineEmits<{ close: [] }>();
    const pickerRef = ref<HTMLElement | null>(null);
    const providerNavRef = ref<HTMLElement | null>(null);
    const modelListRef = ref<HTMLElement | null>(null);
    const searchInputRef = ref<InstanceType<typeof SearchField> | null>(null);
    const listId = useId();
    const { scrollFadeStyle } = useScrollFade(modelListRef);
    const { scrollFadeStyle: providerFadeStyle } = useScrollFade(providerNavRef, 12);
    const localSearchQuery = ref(props.data?.searchQuery ?? '');
    const hasFilter = computed(() => Boolean(localSearchQuery.value.trim()));
    const selectedProviderId = ref<number | 'favorites' | null>(
        props.data?.selectedProviderId ?? props.data?.activeProviderId ?? null
    );
    const highlightedIndex = ref(0);
    const navigationMode = ref<'pointer' | 'keyboard'>('pointer');
    const selecting = ref(false);
    const savingFavorites = ref(false);
    const permissionOpen = ref(false);
    const draftLevel = ref<SelectableReasoningLevel>();
    const draftSpeed = ref<ModelSpeedMode>();
    const previewPosition = ref<{ left: string; top: string }>();
    const favoriteIds = computed(() => new Set(props.data?.favoriteModelIds));
    const allModels = computed(() => props.data?.models ?? []);
    const providers = computed(() => [
        ...new Map(
            allModels.value.map((model) => [
                model.providerId,
                {
                    id: model.providerId,
                    name: model.providerName,
                    logo: model.providerLogo,
                },
            ])
        ).values(),
    ]);
    const models = computed(() => {
        if (hasFilter.value)
            return filterModelDropdownItems(allModels.value, localSearchQuery.value);
        if (selectedProviderId.value === 'favorites')
            return allModels.value.filter((model) => favoriteIds.value.has(model.id));
        if (selectedProviderId.value === null) return allModels.value;
        return allModels.value.filter((model) => model.providerId === selectedProviderId.value);
    });
    const highlightedModel = computed(() => models.value[highlightedIndex.value]);
    const speedTarget = computed(() =>
        navigationMode.value === 'keyboard' || draftSpeed.value
            ? highlightedModel.value
            : (models.value.find(isCurrent) ?? models.value[0])
    );
    const supportsFast = computed(() => speedTarget.value?.speedModes?.includes('fast') ?? false);
    const speedMode = computed(() =>
        supportsFast.value ? (draftSpeed.value ?? savedSpeed(speedTarget.value)) : 'standard'
    );

    function savedSpeed(model?: ModelDropdownItem): ModelSpeedMode {
        return model && isCurrent(model) ? (props.data?.speedMode ?? 'standard') : 'standard';
    }
    const emptyTitle = computed(() => {
        if (hasFilter.value) return t('popup.modelDropdown.empty.noMatches');
        if (selectedProviderId.value === 'favorites')
            return t('popup.modelDropdown.empty.noFavorites');
        return t('popup.modelDropdown.empty.noModels');
    });

    function isCurrent(model: ModelDropdownItem) {
        return (
            model.modelId === (props.data?.selectedModelId || props.data?.activeModelId) &&
            model.providerId === (props.data?.selectedProviderId ?? props.data?.activeProviderId)
        );
    }

    function savedLevel(model: ModelDropdownItem) {
        const levels = model.reasoningLevels;
        if (!levels?.length) return undefined;
        const requested =
            (isCurrent(model) ? props.data?.reasoningLevel : undefined) ??
            model.reasoningLevel ??
            DEFAULT_REASONING_LEVEL;
        if (levels.includes(requested)) return requested;
        const available = Object.fromEntries(
            SELECTABLE_REASONING_LEVELS.map((level) => [
                level,
                levels.includes(level) ? level : null,
            ])
        );
        return clampReasoningLevel(available, requested);
    }

    const reservedShortcuts = computed(
        () =>
            new Set(
                [...(props.data?.reservedShortcuts ?? []), props.data?.toggleShortcut].map(
                    normalizeLocalShortcutString
                )
            )
    );
    const actionModifier = isMacPlatform() ? 'Ctrl' : 'Alt';
    const speedShortcut = computed(() => availableShortcut(`${actionModifier}+F`));
    const permissionShortcut = computed(() => availableShortcut(`${actionModifier}+P`));
    const rows = computed(() =>
        models.value.map((model, index) => ({
            model,
            index,
            current: isCurrent(model),
            level: savedLevel(model),
            shortcut: index < 9 ? availableShortcut(`Mod+${index + 1}`) : null,
        }))
    );

    function availableShortcut(shortcut: string) {
        return reservedShortcuts.value.has(shortcut) ? null : shortcut;
    }

    function clearPreview() {
        draftLevel.value = undefined;
        draftSpeed.value = undefined;
        previewPosition.value = undefined;
    }

    function preview(level?: SelectableReasoningLevel, speed?: ModelSpeedMode, anchor?: number) {
        draftLevel.value = level;
        draftSpeed.value = speed;
        if (!level && !speed) return clearPreview();
        const bounds = pickerRef.value?.getBoundingClientRect();
        const row = highlightedRow()?.getBoundingClientRect();
        if (!row || !bounds) return;
        const levels = highlightedModel.value?.reasoningLevels ?? [];
        const fraction = level && levels.length ? (levels.indexOf(level) + 1) / levels.length : 0.5;
        const center = (anchor ?? row.left + row.width * fraction) - bounds.left;
        const inset = speed ? 86 : 58;
        previewPosition.value = {
            left: `${Math.max(inset, Math.min(bounds.width - inset, center))}px`,
            top: `${Math.max(34, row.top - bounds.top - 8)}px`,
        };
    }

    async function handleSelect(
        model: ModelDropdownItem,
        level = savedLevel(model),
        close = true,
        speed?: ModelSpeedMode
    ) {
        if (selecting.value) return;
        selecting.value = true;
        const selectedSpeed = model.speedModes?.includes('fast')
            ? (speed ?? savedSpeed(model))
            : props.data?.speedMode === 'fast'
              ? 'standard'
              : undefined;
        try {
            if (!props.onModelSelect) throw new Error('Model selection callback is unavailable');
            if (selectedSpeed !== undefined)
                await props.onModelSelect(model.id, level, close, selectedSpeed);
            else if (!close) await props.onModelSelect(model.id, level, false);
            else if (level !== undefined) await props.onModelSelect(model.id, level);
            else await props.onModelSelect(model.id);
            clearPreview();
            if (close) emit('close');
        } catch (error) {
            alert.error(t('popup.modelDropdown.actionFailed'));
            log.error('[SearchView] Failed to select model:', error);
        } finally {
            selecting.value = false;
        }
    }

    function toggleSpeedMode() {
        const model = speedTarget.value;
        if (!model || !supportsFast.value || !props.onModelSelect) return;
        void handleSelect(
            model,
            model === highlightedModel.value ? draftLevel.value : undefined,
            false,
            speedMode.value === 'fast' ? 'standard' : 'fast'
        );
    }

    async function toggleFavorite(id: number) {
        if (!props.onFavoritesChange || savingFavorites.value) return;
        const updated = new Set(favoriteIds.value);
        if (updated.has(id)) updated.delete(id);
        else updated.add(id);
        savingFavorites.value = true;
        try {
            await props.onFavoritesChange([...updated]);
            if (selectedProviderId.value === 'favorites' && !updated.has(id))
                searchInputRef.value?.focus();
        } catch (error) {
            alert.error(t('popup.modelDropdown.actionFailed'));
            log.error('[SearchView] Failed to save favorites:', error);
        } finally {
            savingFavorites.value = false;
        }
    }

    async function handlePermissionModeChange(mode: ToolPermissionMode) {
        if (!props.onPermissionModeSelect || selecting.value) return;
        selecting.value = true;
        try {
            await props.onPermissionModeSelect(mode);
        } catch (error) {
            alert.error(t('popup.modelDropdown.actionFailed'));
            log.error('[SearchView] Failed to change session permission mode:', error);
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
        navigationMode.value = query ? 'keyboard' : 'pointer';
        try {
            await props.onSearchQueryChange?.(query);
        } catch (error) {
            localSearchQuery.value = props.data?.searchQuery ?? '';
            alert.error(t('popup.modelDropdown.actionFailed'));
            log.error('[SearchView] Failed to search models:', error);
        }
    }

    function setProviderFilter(provider: number | 'favorites') {
        selectedProviderId.value = provider;
        if (hasFilter.value) void handleSearchInput('');
    }

    function handleProviderNavigation(event: KeyboardEvent) {
        const nav = providerNavRef.value;
        if (!nav) return;
        const buttons = [...nav.querySelectorAll<HTMLButtonElement>('[data-provider-index]')];
        const active = buttons.indexOf(event.target as HTMLButtonElement);
        if (active < 0) return;
        if (event.key === 'ArrowRight') {
            event.preventDefault();
            searchInputRef.value?.focus();
            return;
        }
        const index =
            event.key === 'ArrowDown'
                ? (active + 1) % buttons.length
                : event.key === 'ArrowUp'
                  ? (active + buttons.length - 1) % buttons.length
                  : event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? buttons.length - 1
                      : active;
        if (index === active) return;
        event.preventDefault();
        const button = buttons[index]!;
        button.click();
        button.focus();
        navigationMode.value = 'keyboard';
    }

    function highlightedRow() {
        return modelListRef.value?.querySelector<HTMLElement>(
            `[data-model-id="${highlightedModel.value?.id}"]`
        );
    }

    async function scrollToHighlighted(focus = false) {
        await nextTick();
        const row = highlightedRow();
        if (!row) return;
        if (focus)
            (row.querySelector<HTMLElement>('[role="slider"]') ?? row).focus({
                preventScroll: true,
            });
        row.scrollIntoView?.({ block: 'nearest' });
    }

    function highlight(index: number, source: 'keyboard' | 'pointer') {
        if (index !== highlightedIndex.value || source !== navigationMode.value) clearPreview();
        navigationMode.value = source;
        highlightedIndex.value = index;
    }

    function resetHighlight() {
        clearPreview();
        highlightedIndex.value = hasFilter.value
            ? 0
            : Math.max(0, models.value.findIndex(isCurrent));
        void scrollToHighlighted();
    }

    function handleKeyDownCapture(event: KeyboardEvent) {
        if (event.isComposing || event.keyCode === 229 || !(event.target instanceof Element))
            return;
        if (!event.target.closest('[data-effort-slider]')) return;
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.stopPropagation();
            handleKeyDown(event);
        } else if (
            ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageDown', 'PageUp'].includes(event.key)
        ) {
            const row = event.target.closest<HTMLElement>('[data-model-index]');
            if (row) highlight(Number(row.dataset.modelIndex), 'keyboard');
        }
    }

    function handleKeyDown(event: KeyboardEvent) {
        if (event.isComposing || event.keyCode === 229) return;
        const target = event.target instanceof Element ? event.target : document.activeElement;
        if (target?.closest('[data-permission-mode-options]')) return;
        if (event.key === 'Escape' || matchShortcut(props.data?.toggleShortcut, event)) {
            event.preventDefault();
            emit('close');
            return;
        }
        if (selecting.value) return;
        const row = target?.closest<HTMLElement>('[data-model-index]');
        const index = row ? Number(row.dataset.modelIndex) : highlightedIndex.value;
        const toggleSpeed =
            matchShortcut(speedShortcut.value, event) || (row && matchShortcut('F', event));
        const openPermissions =
            matchShortcut(permissionShortcut.value, event) || (row && matchShortcut('P', event));
        if (toggleSpeed || openPermissions) {
            event.preventDefault();
            if (event.repeat) return;
            if (row) highlight(index, 'keyboard');
            if (toggleSpeed) toggleSpeedMode();
            else if (props.onPermissionModeSelect) permissionOpen.value = true;
            return;
        }
        if (
            target?.closest(
                '[data-provider-nav], [data-permission-mode-trigger], [data-favorite-model], [data-speed-toggle], [data-settings-action]'
            )
        )
            return;
        const shortcut = rows.value.slice(0, 9).find((item) => matchShortcut(item.shortcut, event));
        if (shortcut) {
            event.preventDefault();
            if (!event.repeat)
                void handleSelect(
                    shortcut.model,
                    shortcut.index === highlightedIndex.value ? draftLevel.value : undefined
                );
            return;
        }
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (!models.value.length) return;
            const next = index + (event.key === 'ArrowDown' ? 1 : -1);
            highlight(Math.min(models.value.length - 1, Math.max(0, next)), 'keyboard');
            void scrollToHighlighted(Boolean(row));
        } else if (event.key === 'Enter' || (row && event.key === ' ')) {
            event.preventDefault();
            const model = models.value[index];
            if (model && !event.repeat)
                void handleSelect(
                    model,
                    index === highlightedIndex.value ? draftLevel.value : undefined
                );
        } else if (
            !row &&
            event.key === 'ArrowRight' &&
            (!(target instanceof HTMLInputElement) || target.selectionStart === target.value.length)
        ) {
            event.preventDefault();
            void scrollToHighlighted(true);
        } else if (event.key === 'ArrowLeft' && row && !row.hasAttribute('data-effort-slider')) {
            event.preventDefault();
            searchInputRef.value?.focus();
        }
    }

    function handleOverlayShown() {
        resetHighlight();
        searchInputRef.value?.focus();
    }

    watch(
        () => props.data?.searchQuery,
        (query) => {
            localSearchQuery.value = query ?? '';
        }
    );
    watch(
        [models, localSearchQuery, selectedProviderId],
        ([next, query, provider], [previous, previousQuery, previousProvider]) => {
            if (query !== previousQuery || provider !== previousProvider) return resetHighlight();
            const previousId = previous[highlightedIndex.value]?.id;
            const index = next.findIndex((model) => model.id === previousId);
            if (index < 0) resetHighlight();
            else highlight(index, navigationMode.value);
        }
    );
    watch(
        providers,
        (next) => {
            if (
                typeof selectedProviderId.value === 'number' &&
                !next.some((provider) => provider.id === selectedProviderId.value)
            ) {
                selectedProviderId.value = next[0]?.id ?? null;
            }
        },
        { immediate: true }
    );
    resetHighlight();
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
            class="model-dropdown-popover search-surface-elevated flex h-114 w-105 flex-col overflow-hidden rounded-card font-serif text-text-primary"
            :style="{
                maxHeight: 'var(--search-overlay-max-height, 30rem)',
                maxWidth: 'var(--search-overlay-max-width, 100%)',
            }"
            @keydown.capture="handleKeyDownCapture"
            @keydown="handleKeyDown"
        >
            <div class="flex min-h-0 min-w-0 flex-1">
                <nav
                    class="flex w-13 shrink-0 flex-col items-center inset-shadow-hairline-r"
                    data-provider-nav
                    :aria-label="t('popup.modelDropdown.providers')"
                    @keydown="handleProviderNavigation"
                >
                    <div
                        ref="providerNavRef"
                        class="flex min-h-0 w-full flex-1 flex-col items-center overflow-y-auto"
                        data-scroll-fade
                        :style="providerFadeStyle"
                    >
                        <Button
                            variant="quiet"
                            class="relative h-13 w-10 shrink-0 rounded-none px-0 text-text-heading inset-shadow-hairline-b"
                            data-provider-index="favorites"
                            :aria-label="t('popup.modelDropdown.favorites')"
                            :title="t('popup.modelDropdown.favorites')"
                            :aria-pressed="!hasFilter && selectedProviderId === 'favorites'"
                            @click="setProviderFilter('favorites')"
                        >
                            <AppIcon name="star" class="size-6 shrink-0 fill-icon" />
                            <span
                                v-if="!hasFilter && selectedProviderId === 'favorites'"
                                class="absolute right-0 h-5 w-0.5 rounded-full bg-text-primary"
                            />
                        </Button>
                        <Button
                            v-for="provider in providers"
                            :key="provider.id"
                            variant="quiet"
                            class="relative h-12 w-10 shrink-0 px-0"
                            :data-provider-index="provider.id"
                            :aria-label="provider.name"
                            :title="provider.name"
                            :aria-pressed="!hasFilter && selectedProviderId === provider.id"
                            @click="setProviderFilter(provider.id)"
                        >
                            <img
                                v-if="provider.logo && providerLogos[provider.logo]"
                                :src="providerLogos[provider.logo]"
                                alt=""
                                class="size-6 shrink-0 rounded-full object-contain"
                            />
                            <span
                                v-else
                                aria-hidden="true"
                                class="flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-sunken text-xs font-semibold"
                            >
                                {{ provider.name.charAt(0) }}
                            </span>
                            <span
                                v-if="!hasFilter && selectedProviderId === provider.id"
                                class="absolute right-0 h-5 w-0.5 rounded-full bg-text-primary"
                            />
                        </Button>
                    </div>
                    <Button
                        variant="quiet"
                        class="h-13 w-10 shrink-0 px-0"
                        :aria-label="t('popup.modelDropdown.settingsCenter')"
                        :title="t('popup.modelDropdown.settingsCenter')"
                        @click="openSettingsFromEmptyState"
                    >
                        <AppIcon name="plus" class="size-6 shrink-0" />
                    </Button>
                </nav>
                <div class="flex min-h-0 min-w-0 flex-1 flex-col">
                    <header class="popover-search-header px-0.75">
                        <SearchField
                            ref="searchInputRef"
                            type="search"
                            :model-value="localSearchQuery"
                            :placeholder="t('popup.modelDropdown.searchPlaceholder')"
                            :aria-label="t('popup.modelDropdown.searchPlaceholder')"
                            :aria-controls="listId"
                            @update:model-value="handleSearchInput"
                        />
                    </header>
                    <div
                        class="flex shrink-0 items-center justify-between gap-1 px-3.5 pb-2 inset-shadow-hairline-b"
                    >
                        <Button
                            variant="ghost"
                            size="sm"
                            class="shrink-0 gap-1.5 font-normal focus-visible:underline aria-pressed:bg-surface-selected aria-pressed:text-text-heading"
                            data-speed-toggle
                            :aria-label="t('popup.modelDropdown.speed.fast')"
                            :aria-keyshortcuts="
                                speedShortcut
                                    ? `F ${speedShortcut.replace('Ctrl', 'Control')}`
                                    : 'F'
                            "
                            :aria-pressed="speedMode === 'fast'"
                            :disabled="!supportsFast || !onModelSelect"
                            @click="toggleSpeedMode"
                        >
                            <AppIcon
                                name="zap"
                                class="size-4"
                                :class="{ 'fill-icon text-status-warning': speedMode === 'fast' }"
                            />
                            {{ t('popup.modelDropdown.speed.fast') }}
                            <Keycap
                                v-if="speedShortcut && supportsFast"
                                aria-hidden="true"
                                tone="subtle"
                            >
                                {{ formatShortcutForDisplay(speedShortcut) }}
                            </Keycap>
                        </Button>
                        <PermissionModePicker
                            v-model:open="permissionOpen"
                            :boundary="pickerRef"
                            :model-value="data?.permissionMode ?? 'ask'"
                            :disabled="selecting || !onPermissionModeSelect"
                            align="end"
                            @update:model-value="handlePermissionModeChange"
                        >
                            <template #trigger="{ disabled, icon, label }">
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    class="min-w-0 gap-1.5 font-normal focus-visible:underline"
                                    data-permission-mode-trigger
                                    data-testid="model-picker-permission-mode"
                                    :aria-keyshortcuts="
                                        permissionShortcut
                                            ? `P ${permissionShortcut.replace('Ctrl', 'Control')}`
                                            : 'P'
                                    "
                                    :disabled="disabled"
                                >
                                    <AppIcon :name="icon" class="size-4 shrink-0" />
                                    <span class="truncate">{{ label }}</span>
                                    <AppIcon name="chevron-down" class="size-3.5 shrink-0" />
                                    <Keycap
                                        v-if="permissionShortcut"
                                        aria-hidden="true"
                                        tone="subtle"
                                    >
                                        {{ formatShortcutForDisplay(permissionShortcut) }}
                                    </Keycap>
                                </Button>
                            </template>
                        </PermissionModePicker>
                    </div>
                    <div
                        :id="listId"
                        ref="modelListRef"
                        data-scroll-fade
                        data-model-list
                        class="popover-scrollport flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-0.75 py-3"
                        :style="scrollFadeStyle"
                        role="group"
                        :aria-label="t('popup.modelDropdown.title')"
                        @scroll="previewPosition = undefined"
                        @focusout="previewPosition = undefined"
                    >
                        <ModelEffortRow
                            v-for="row in rows"
                            :key="row.model.id"
                            v-bind="row"
                            :highlighted="row.index === highlightedIndex"
                            :favorite="favoriteIds.has(row.model.id)"
                            :level="
                                row.index === highlightedIndex
                                    ? (draftLevel ?? row.level)
                                    : row.level
                            "
                            :speed="
                                row.index === highlightedIndex && draftSpeed
                                    ? draftSpeed
                                    : savedSpeed(row.model)
                            "
                            :keyboard="navigationMode === 'keyboard'"
                            :disabled="selecting"
                            @highlight="highlight(row.index, $event)"
                            @preview="preview"
                            @select="
                                (level, close, speed) =>
                                    handleSelect(row.model, level, close, speed)
                            "
                            @favorite="toggleFavorite(row.model.id)"
                        />
                        <EmptyState
                            v-if="!rows.length"
                            :title="emptyTitle"
                            :icon="
                                hasFilter
                                    ? 'search'
                                    : selectedProviderId === 'favorites'
                                      ? 'star'
                                      : 'database'
                            "
                            size="compact"
                            class="h-full"
                        >
                            <template v-if="!hasFilter && !allModels.length" #actions>
                                <Button
                                    variant="soft"
                                    size="sm"
                                    data-settings-action
                                    @click="openSettingsFromEmptyState"
                                >
                                    {{ t('popup.modelDropdown.settingsCenter') }}
                                </Button>
                            </template>
                        </EmptyState>
                    </div>
                </div>
            </div>
            <div
                v-if="previewPosition"
                data-current-model-settings
                :data-effort="draftLevel"
                aria-live="polite"
                class="pointer-events-none absolute z-30 flex -translate-x-1/2 -translate-y-full items-center gap-2 rounded-panel bg-surface-elevated px-3 py-1.5 text-sm leading-4.5 font-medium whitespace-nowrap shadow-popover"
                :style="previewPosition"
            >
                <template v-if="draftLevel">
                    <span class="size-2 rounded-full bg-text-secondary" />
                    <span data-current-reasoning-level>
                        {{ t(`popup.modelDropdown.level.${draftLevel}`) }}
                    </span>
                </template>
                <span
                    v-if="draftSpeed"
                    class="flex items-center gap-1"
                    :class="draftSpeed === 'fast' ? 'text-status-warning' : 'text-text-secondary'"
                >
                    <AppIcon v-if="draftSpeed === 'fast'" name="zap" class="size-3.5 fill-icon" />
                    {{ t(`popup.modelDropdown.speed.${draftSpeed}`) }}
                </span>
            </div>
        </div>
    </FocusScope>
</template>
