<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { EmptyState } from '@components/ui/empty-state';
    import { useScrollFade } from '@composables/useScrollFade';
    import {
        clampReasoningLevel,
        DEFAULT_REASONING_LEVEL,
        type ModelSpeedMode,
        SELECTABLE_REASONING_LEVELS,
        type SelectableReasoningLevel,
    } from '@touchai/models/contracts';
    import { motion } from 'motion-v';
    import { FocusScope } from 'reka-ui';
    import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import { useSearchWindowApi } from '@/app/api/windows/presentation';
    import { Button } from '@/components/ui/button';
    import PermissionModePicker from '@/components/ui/permission-mode-picker/PermissionModePicker.vue';
    import { ResultShortcut } from '@/components/ui/result-panel';
    import { SearchField } from '@/components/ui/search-field';
    import { Tooltip } from '@/components/ui/tooltip';
    import { tooltipSurfaceClass } from '@/components/ui/tooltip/presentation';
    import { useAlert } from '@/composables/useAlert';
    import { useMotion } from '@/composables/useMotion';
    import { MOTION_DURATIONS } from '@/config/motion';
    import type { ToolPermissionMode } from '@/config/permissions';
    import {
        MODEL_PICKER_MIN_HEIGHT,
        SEARCH_SURFACE_EASING,
        SEARCH_SURFACE_MOTION,
    } from '@/config/searchWindow';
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
            close?: boolean
        ) => void | Promise<void>;
        onFavoritesChange?: (ids: number[]) => void | Promise<void>;
        onSpeedModeSelect?: (mode: ModelSpeedMode) => void | Promise<void>;
        onPermissionModeSelect?: (mode: ToolPermissionMode) => void | Promise<void>;
        onSearchQueryChange?: (query: string) => void | Promise<void>;
    }>();
    const emit = defineEmits<{ close: [] }>();
    const pickerRef = ref<HTMLElement | null>(null);
    const layoutRef = ref<HTMLElement | null>(null);
    const providerNavRef = ref<HTMLElement | null>(null);
    const modelListRef = ref<HTMLElement | null>(null);
    const searchInputRef = ref<InstanceType<typeof SearchField> | null>(null);
    const listId = useId();
    const providerOffset = ref<number>();
    const { duration, reducedMotion, choreography } = useMotion();
    const { scrollFadeStyle } = useScrollFade(modelListRef);
    const { scrollFadeStyle: providerFadeStyle } = useScrollFade(providerNavRef, 12);
    const localSearchQuery = ref(props.data?.searchQuery ?? '');
    const hasFilter = computed(() => Boolean(localSearchQuery.value.trim()));
    const selectedProviderId = ref<number | 'favorites' | null>(
        props.data?.selectedProviderId ?? props.data?.activeProviderId ?? null
    );
    const showingFavorites = computed(
        () => !hasFilter.value && selectedProviderId.value === 'favorites'
    );
    const highlightedIndex = ref(0);
    const navigationMode = ref<'pointer' | 'keyboard'>('pointer');
    const showShortcuts = ref(false);
    const selecting = ref(false);
    const savingFavorites = ref(false);
    const permissionOpen = ref(false);
    const draftLevel = ref<SelectableReasoningLevel>();
    const fast = computed(() => props.data?.speedMode === 'fast');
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
    const isMac = isMacPlatform();
    const shortcutModifier = isMac ? 'Meta' : 'Control';
    const actionModifier = isMac ? 'Ctrl' : 'Alt';
    const speedShortcut = computed(() => availableShortcut(`${actionModifier}+F`));
    const permissionShortcut = computed(() => availableShortcut(`${actionModifier}+P`));
    const favoriteShortcut = computed(() => availableShortcut('S'));
    const keyboardHelp = computed(() =>
        t('popup.modelDropdown.keyboardHelp', { modifier: isMac ? '⌘' : 'Ctrl' })
    );
    const fastKeyboardHelp = computed(() =>
        speedShortcut.value
            ? t('popup.modelDropdown.speed.shortcutHelp', {
                  shortcut: formatShortcutForDisplay(speedShortcut.value),
              })
            : t('popup.modelDropdown.speed.modelShortcutHelp')
    );
    const permissionKeyboardHelp = computed(() =>
        permissionShortcut.value
            ? t('popup.modelDropdown.permissions.shortcutHelp', {
                  shortcut: formatShortcutForDisplay(permissionShortcut.value),
              })
            : t('popup.modelDropdown.permissions.modelShortcutHelp')
    );
    const keyboardHintGridClasses: Record<number, string> = {
        1: 'grid-cols-1',
        2: 'grid-cols-2',
        3: 'grid-cols-3',
        4: 'grid-cols-4',
    };
    const keyboardHintRows = computed(() => {
        const hints: { id: string; keys: string[]; label: string }[] = [];
        if (providers.value.length > 1)
            hints.push({
                id: 'providers',
                keys: ['Tab'],
                label: t('popup.modelDropdown.keyboardHint.providers'),
            });
        if (models.value.length) {
            hints.push({
                id: 'models',
                keys: ['↑', '↓'],
                label: t('popup.modelDropdown.keyboardHint.models'),
            });
            if (models.value.some((model) => model.reasoningLevels?.length))
                hints.push({
                    id: 'effort',
                    keys: ['←', '→'],
                    label: t('popup.modelDropdown.keyboardHint.effort'),
                });
            if (props.onSpeedModeSelect)
                hints.push({
                    id: 'speed',
                    keys: ['F'],
                    label: t('popup.modelDropdown.speed.fast'),
                });
            if (props.onPermissionModeSelect)
                hints.push({
                    id: 'permissions',
                    keys: ['P'],
                    label: t('popup.modelDropdown.permissions'),
                });
            if (props.onFavoritesChange && favoriteShortcut.value)
                hints.push({
                    id: 'favorite',
                    keys: [favoriteShortcut.value],
                    label: t('popup.modelDropdown.favorites'),
                });
            hints.push({
                id: 'select',
                keys: ['Enter'],
                label: t('popup.modelDropdown.keyboardHint.select'),
            });
        }
        hints.push({
            id: 'close',
            keys: ['Esc'],
            label: t('popup.modelDropdown.keyboardHint.close'),
        });
        const splitAt = Math.ceil(hints.length / 2);
        return [
            { id: 'first', hints: hints.slice(0, splitAt) },
            { id: 'second', hints: hints.slice(splitAt) },
        ].filter((row) => row.hints.length > 0);
    });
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
        previewPosition.value = undefined;
    }

    function preview(level?: SelectableReasoningLevel, anchor?: number) {
        if (!level) return clearPreview();
        draftLevel.value = level;
        const bounds = pickerRef.value?.getBoundingClientRect();
        const row = highlightedRow()?.getBoundingClientRect();
        if (!row || !bounds) return;
        const levels = highlightedModel.value?.reasoningLevels ?? [];
        const fraction = levels.length ? (levels.indexOf(level) + 1) / levels.length : 0.5;
        const center = (anchor ?? row.left + row.width * fraction) - bounds.left;
        const search = searchInputRef.value?.$el.getBoundingClientRect();
        const right =
            search && row.top - row.height < search.bottom
                ? search.right - bounds.left
                : bounds.width;
        const inset = 58;
        previewPosition.value = {
            left: `${Math.max(inset, Math.min(right - inset, center))}px`,
            top: `${Math.max(34, row.top - bounds.top - 8)}px`,
        };
    }

    async function handleSelect(model: ModelDropdownItem, level = savedLevel(model), close = true) {
        if (selecting.value) return;
        selecting.value = true;
        try {
            if (!props.onModelSelect) throw new Error('Model selection callback is unavailable');
            if (!close) await props.onModelSelect(model.id, level, false);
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

    async function toggleSpeedMode() {
        try {
            await props.onSpeedModeSelect?.(fast.value ? 'standard' : 'fast');
        } catch (error) {
            alert.error(t('popup.modelDropdown.actionFailed'));
            log.error('[SearchView] Failed to change session speed mode:', error);
        }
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
            await searchWindow.openSettingsWindow('models');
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

    let providerDirection = 1;

    function setProviderFilter(provider: number | 'favorites', backward?: boolean) {
        const order = ['favorites', ...providers.value.map((item) => item.id)];
        const reverse =
            backward ?? order.indexOf(provider) < order.indexOf(selectedProviderId.value ?? '');
        providerDirection = reverse ? -1 : 1;
        selectedProviderId.value = provider;
        if (hasFilter.value) void handleSearchInput('');
    }

    function cycleIndex(current: number, count: number, backward: boolean) {
        if (current < 0) return backward ? count - 1 : 0;
        return (current + (backward ? -1 : 1) + count) % count;
    }

    function canCycleProvider(backward: boolean) {
        const list = providers.value;
        const current = list.findIndex((provider) => provider.id === selectedProviderId.value);
        const next = list[cycleIndex(current, list.length, backward)];
        return Boolean(next && next.id !== selectedProviderId.value);
    }

    function cycleProvider(backward: boolean, target: Element | null) {
        const list = providers.value;
        const current = list.findIndex((provider) => provider.id === selectedProviderId.value);
        const next = list[cycleIndex(current, list.length, backward)];
        if (!next || next.id === selectedProviderId.value) return;
        const row = target?.closest<HTMLElement>('[data-model-index]');
        const providerButton = target?.closest<HTMLButtonElement>('[data-provider-index]');
        setProviderFilter(next.id, backward);
        navigationMode.value = 'keyboard';
        if (row) void scrollToHighlighted(true);
        else if (providerButton) {
            void nextTick(() =>
                providerNavRef.value
                    ?.querySelector<HTMLButtonElement>(`[data-provider-index="${next.id}"]`)
                    ?.focus({ preventScroll: true })
            );
        }
    }

    function headerActions() {
        return [
            ...(pickerRef.value?.querySelectorAll<HTMLButtonElement>('header button:enabled') ??
                []),
        ];
    }

    function handleActionNavigation(event: KeyboardEvent, action: HTMLButtonElement) {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'ArrowDown') {
            if (highlightedModel.value) void scrollToHighlighted(true);
            else searchInputRef.value?.focus();
            return;
        }
        const actions = headerActions();
        const index = actions.indexOf(action) + (event.key === 'ArrowRight' ? 1 : -1);
        if (index < 0) searchInputRef.value?.focus();
        else actions[index]?.focus();
    }

    function handleProviderNavigation(event: KeyboardEvent) {
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.isComposing)
            return;
        const nav = event.currentTarget as HTMLElement;
        const buttons = [...nav.querySelectorAll<HTMLButtonElement>('button:enabled')];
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
        if (button.hasAttribute('data-provider-index')) button.click();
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
            row.querySelector<HTMLElement>('[role="slider"], [role="option"]')?.focus({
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

    function hideShortcuts() {
        showShortcuts.value = false;
    }

    function handleKeyUp(event: KeyboardEvent) {
        if (event.key === shortcutModifier) hideShortcuts();
    }

    onMounted(() => window.addEventListener('blur', hideShortcuts));
    onBeforeUnmount(() => window.removeEventListener('blur', hideShortcuts));

    function handleKeyDownCapture(event: KeyboardEvent) {
        if (
            permissionOpen.value ||
            event.isComposing ||
            event.keyCode === 229 ||
            !(event.target instanceof Element)
        )
            return;
        if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey) {
            if (!canCycleProvider(event.shiftKey) && !event.target.closest('[data-model-index]'))
                return;
            event.stopPropagation();
            handleKeyDown(event);
            return;
        }
        if (
            event.target instanceof HTMLButtonElement &&
            event.target.matches('[data-speed-toggle], [data-permission-mode-trigger]') &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            !event.shiftKey
        ) {
            handleActionNavigation(event, event.target);
            return;
        }
        if (!event.target.closest('[role="slider"]')) return;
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
        if (permissionOpen.value || event.isComposing || event.keyCode === 229) return;
        const target = event.target instanceof Element ? event.target : document.activeElement;
        if (target?.closest('[data-permission-mode-options]')) return;
        if (event.key === 'Escape' || matchShortcut(props.data?.toggleShortcut, event)) {
            event.preventDefault();
            emit('close');
            return;
        }
        const row = target?.closest<HTMLElement>('[data-model-index]');
        if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey) {
            const canCycle = canCycleProvider(event.shiftKey);
            if (!canCycle && !row) return;
            event.preventDefault();
            if (!event.repeat && !selecting.value && canCycle)
                cycleProvider(event.shiftKey, target);
            return;
        }
        if (selecting.value) return;
        const index = row ? Number(row.dataset.modelIndex) : highlightedIndex.value;
        const model = models.value[index];
        const toggleSpeed =
            props.onSpeedModeSelect &&
            (matchShortcut(speedShortcut.value, event) || (row && matchShortcut('F', event)));
        const openPermissions =
            props.onPermissionModeSelect &&
            (matchShortcut(permissionShortcut.value, event) || (row && matchShortcut('P', event)));
        const favoriteShortcutPressed =
            row &&
            props.onFavoritesChange &&
            favoriteShortcut.value &&
            matchShortcut(favoriteShortcut.value, event);
        if (toggleSpeed || openPermissions || favoriteShortcutPressed) {
            event.preventDefault();
            if (event.repeat) return;
            if (toggleSpeed) void toggleSpeedMode();
            else if (openPermissions) permissionOpen.value = true;
            else if (model && props.onFavoritesChange) void toggleFavorite(model.id);
            return;
        }
        if (
            target?.closest(
                '[data-provider-nav], [data-permission-mode-trigger], [data-favorite-model], [data-speed-toggle], [data-settings-action]'
            )
        )
            return;
        if (event.key === shortcutModifier) {
            showShortcuts.value = true;
            return;
        }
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
            if (event.key === 'ArrowUp' && index === 0) {
                if (!event.repeat) (headerActions()[0] ?? searchInputRef.value)?.focus();
                return;
            }
            if (!models.value.length) return;
            const next = index + (event.key === 'ArrowDown' ? 1 : -1);
            highlight(Math.min(models.value.length - 1, Math.max(0, next)), 'keyboard');
            void scrollToHighlighted(Boolean(row));
        } else if (row && event.key === ' ') {
            event.preventDefault();
            const model = models.value[index];
            if (model && !event.repeat) void toggleFavorite(model.id);
        } else if (event.key === 'Enter') {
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
        } else if (
            event.key === 'ArrowLeft' &&
            !hasFilter.value &&
            target instanceof HTMLInputElement &&
            target.selectionStart === 0 &&
            target.selectionEnd === 0
        ) {
            event.preventDefault();
            const nav = providerNavRef.value;
            const provider = nav?.querySelector<HTMLButtonElement>(
                `[data-provider-index="${selectedProviderId.value}"]`
            );
            (provider ?? nav?.querySelector<HTMLButtonElement>('button'))?.focus();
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
        [providerNavRef, selectedProviderId, providers],
        ([nav]) => {
            const active = nav?.querySelector<HTMLElement>('[aria-pressed="true"]');
            providerOffset.value = active?.offsetTop;
            active?.scrollIntoView?.({ block: 'nearest' });
        },
        { flush: 'post' }
    );

    let resizeAnimation: Animation | undefined;
    let contentAnimation: Animation | undefined;
    let listAnimation: Animation | undefined;

    function stopMotion() {
        resizeAnimation?.cancel();
        contentAnimation?.cancel();
        listAnimation?.cancel();
    }

    onBeforeUnmount(stopMotion);
    watch(reducedMotion, (reduced) => {
        if (reduced) stopMotion();
    });
    watch(
        [hasFilter, () => models.value.length, () => providers.value.length, selectedProviderId],
        async ([filtered, , , provider], [, , , previousProvider]) => {
            const picker = pickerRef.value;
            const layout = layoutRef.value;
            const header = layout?.querySelector('header');
            if (!picker?.animate || !layout || !header || reducedMotion.value) return;
            const width = picker.offsetWidth;
            const height = picker.offsetHeight;
            const inset = header.offsetLeft;
            await nextTick();
            if (picker !== pickerRef.value || reducedMotion.value) return;
            resizeAnimation?.cancel();
            contentAnimation?.cancel();
            const targetWidth = picker.offsetWidth;
            const targetHeight = picker.offsetHeight;
            const shift = inset - header.offsetLeft;
            const timing = {
                duration: duration(SEARCH_SURFACE_MOTION.durationMs),
                easing: SEARCH_SURFACE_EASING,
            };
            if (width !== targetWidth || height !== targetHeight) {
                resizeAnimation = picker.animate(
                    [
                        { width: `${width}px`, height: `${height}px` },
                        { width: `${targetWidth}px`, height: `${targetHeight}px` },
                    ],
                    timing
                );
            }
            if (shift) {
                contentAnimation = layout.animate(
                    [{ marginLeft: `${shift}px` }, { marginLeft: '0px' }],
                    timing
                );
            }
            if (provider !== previousProvider && !filtered) {
                listAnimation?.cancel();
                listAnimation = modelListRef.value?.animate(
                    [
                        { transform: `translateX(${providerDirection * 5}%)`, opacity: 0 },
                        { transform: 'none', opacity: 1 },
                    ],
                    { duration: duration(MOTION_DURATIONS.fast), easing: SEARCH_SURFACE_EASING }
                );
            }
        }
    );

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
            :data-local-keyboard="permissionOpen || undefined"
            :data-navigation-mode="navigationMode"
            data-search-controls="true"
            role="dialog"
            :aria-label="t('popup.modelDropdown.title')"
            class="model-dropdown-popover search-surface-elevated flex flex-col overflow-hidden rounded-panel font-serif text-text-primary"
            :class="hasFilter ? 'w-92' : 'w-105'"
            :style="{
                minHeight: `min(${MODEL_PICKER_MIN_HEIGHT}px, var(--search-overlay-max-height, ${MODEL_PICKER_MIN_HEIGHT}px))`,
                maxHeight: 'min(24rem, var(--search-overlay-max-height, 24rem))',
                maxWidth: 'var(--search-overlay-max-width, 100%)',
            }"
            @keydown.capture="handleKeyDownCapture"
            @keydown="handleKeyDown"
            @keyup.capture="handleKeyUp"
            @focusout="hideShortcuts"
        >
            <div ref="layoutRef" class="flex min-h-0 min-w-0 grow">
                <nav
                    v-if="!hasFilter && allModels.length"
                    class="flex w-13 shrink-0 flex-col items-center gap-1 pb-4"
                    data-provider-nav
                    aria-keyshortcuts="Tab Shift+Tab"
                    :aria-label="t('popup.modelDropdown.providers')"
                    @keydown="handleProviderNavigation"
                >
                    <div
                        ref="providerNavRef"
                        class="relative flex min-h-0 w-full grow flex-col items-center gap-1 overflow-y-auto pt-1.5"
                        data-scroll-fade
                        :style="providerFadeStyle"
                    >
                        <motion.span
                            v-if="providerOffset !== undefined"
                            :initial="false"
                            :animate="{ y: providerOffset }"
                            :transition="choreography.indicator"
                            class="pointer-events-none absolute top-0 size-10 rounded-control bg-model-picker-selection"
                            data-provider-selection
                        />
                        <Button
                            variant="picker"
                            class="relative mb-1 size-10 shrink-0 justify-center rounded-control p-0 aria-pressed:bg-model-picker-selection aria-pressed:bg-transparent"
                            data-provider-index="favorites"
                            :aria-label="t('popup.modelDropdown.favorites')"
                            :title="t('popup.modelDropdown.favorites')"
                            :aria-pressed="showingFavorites"
                            @click="setProviderFilter('favorites')"
                        >
                            <AppIcon
                                name="bookmark"
                                class="size-5 shrink-0 text-search-control"
                                :class="{ 'fill-icon': showingFavorites }"
                            />
                        </Button>
                        <Button
                            v-for="provider in providers"
                            :key="provider.id"
                            variant="picker"
                            class="relative size-10 shrink-0 justify-center rounded-control p-0 aria-pressed:bg-model-picker-selection aria-pressed:bg-transparent"
                            :data-provider-index="provider.id"
                            :aria-label="provider.name"
                            :title="provider.name"
                            :aria-pressed="selectedProviderId === provider.id"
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
                        </Button>
                    </div>
                    <Button
                        variant="ghost"
                        class="size-10 shrink-0 rounded-control px-0"
                        :aria-label="t('popup.modelDropdown.settingsCenter')"
                        :title="t('popup.modelDropdown.settingsCenter')"
                        @click="openSettingsFromEmptyState"
                    >
                        <AppIcon name="plus" class="size-5 shrink-0" />
                    </Button>
                </nav>
                <div class="flex min-h-0 min-w-0 flex-1 flex-col">
                    <header class="popover-search-header flex h-13 items-center gap-1 px-0.75 py-0">
                        <Tooltip
                            as-child
                            :text="keyboardHelp"
                            content-class="pointer-events-none"
                            :delay="350"
                        >
                            <SearchField
                                ref="searchInputRef"
                                class="flex-1"
                                type="search"
                                :model-value="localSearchQuery"
                                :placeholder="t('popup.modelDropdown.searchPlaceholder')"
                                :aria-label="t('popup.modelDropdown.searchPlaceholder')"
                                :aria-controls="listId"
                                @update:model-value="handleSearchInput"
                            />
                        </Tooltip>
                        <Tooltip
                            as-child
                            :text="fastKeyboardHelp"
                            content-class="pointer-events-none"
                            :delay="250"
                            side="bottom"
                        >
                            <Button
                                variant="ghost"
                                size="icon-sm"
                                class="shrink-0"
                                data-speed-toggle
                                :aria-label="t('popup.modelDropdown.speed.fast')"
                                :aria-keyshortcuts="
                                    speedShortcut
                                        ? `F ${speedShortcut.replace('Ctrl', 'Control')}`
                                        : 'F'
                                "
                                :aria-pressed="fast"
                                :disabled="!onSpeedModeSelect"
                                @click="toggleSpeedMode"
                            >
                                <AppIcon
                                    name="zap"
                                    class="size-4 text-search-control"
                                    :class="{ 'fill-icon': fast }"
                                />
                            </Button>
                        </Tooltip>
                        <PermissionModePicker
                            v-model:open="permissionOpen"
                            compact
                            :boundary="pickerRef"
                            :model-value="data?.permissionMode ?? 'ask'"
                            :disabled="selecting || !onPermissionModeSelect"
                            align="end"
                            @update:model-value="handlePermissionModeChange"
                        >
                            <template #trigger="{ disabled, icon, label }">
                                <Tooltip
                                    as-child
                                    :text="permissionKeyboardHelp"
                                    content-class="pointer-events-none"
                                    :delay="250"
                                    side="bottom"
                                >
                                    <Button
                                        variant="chrome"
                                        size="icon-sm"
                                        class="mr-2 shrink-0 focus-visible:bg-focus-surface"
                                        data-permission-mode-trigger
                                        data-testid="model-picker-permission-mode"
                                        :aria-label="`${t('popup.modelDropdown.permissions')} · ${label}`"
                                        :aria-keyshortcuts="
                                            permissionShortcut
                                                ? `P ${permissionShortcut.replace('Ctrl', 'Control')}`
                                                : 'P'
                                        "
                                        :disabled="disabled"
                                    >
                                        <AppIcon :name="icon" class="size-4" />
                                    </Button>
                                </Tooltip>
                            </template>
                        </PermissionModePicker>
                    </header>
                    <div
                        :id="listId"
                        ref="modelListRef"
                        data-scroll-fade
                        data-model-list
                        class="popover-scrollport flex max-h-80 min-h-0 grow flex-col gap-1 overflow-y-auto px-0.75 pt-0.5"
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
                            :favorite-shortcut="favoriteShortcut"
                            :level="
                                row.index === highlightedIndex
                                    ? (draftLevel ?? row.level)
                                    : row.level
                            "
                            :keyboard="navigationMode === 'keyboard'"
                            :show-shortcuts="showShortcuts"
                            :disabled="selecting"
                            @highlight="highlight(row.index, $event)"
                            @preview="preview"
                            @select="(level, close) => handleSelect(row.model, level, close)"
                            @favorite="toggleFavorite(row.model.id)"
                        />
                        <EmptyState
                            v-if="!rows.length"
                            :title="emptyTitle"
                            :icon="
                                hasFilter ? 'search' : showingFavorites ? 'bookmark' : 'database'
                            "
                            :icon-class="{ 'text-search-control': showingFavorites }"
                            size="compact"
                            class="grow"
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
                data-keyboard-hints
                role="group"
                :aria-label="t('popup.modelDropdown.keyboardHints')"
                class="flex min-h-8 shrink-0 flex-col items-center justify-center gap-y-1 bg-search-footer px-2.5 py-1 text-micro leading-4 text-text-tertiary"
            >
                <div
                    v-for="row in keyboardHintRows"
                    :key="row.id"
                    :data-keyboard-hint-row="row.id"
                    class="grid w-full items-center gap-x-2.5"
                    :class="keyboardHintGridClasses[row.hints.length] ?? 'grid-cols-1'"
                >
                    <span
                        v-for="hint in row.hints"
                        :key="hint.id"
                        :data-keyboard-hint="hint.id"
                        class="inline-flex items-center gap-1 justify-self-center whitespace-nowrap"
                    >
                        <ResultShortcut :keys="hint.keys" :label="hint.label" />
                    </span>
                </div>
            </div>
            <div
                v-if="previewPosition && !(showShortcuts && rows[highlightedIndex]?.shortcut)"
                data-current-model-settings
                :data-effort="draftLevel"
                aria-live="polite"
                class="pointer-events-none absolute z-tooltip flex -translate-x-1/2 -translate-y-full items-center gap-2 whitespace-nowrap"
                :class="tooltipSurfaceClass"
                :style="{
                    ...previewPosition,
                    transition: 'left var(--duration-fast) var(--ease-morph)',
                }"
            >
                <span v-if="draftLevel" data-current-reasoning-level>
                    {{ t(`popup.modelDropdown.level.${draftLevel}`) }}
                </span>
            </div>
        </div>
    </FocusScope>
</template>
