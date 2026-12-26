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
    import { TOOL_PERMISSION_MODES, type ToolPermissionMode } from '@/config/permissions';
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
        onModelEffortChange?: (
            modelDbId: number,
            reasoningLevel: SelectableReasoningLevel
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
    const keyboardTarget = ref<'search' | 'model' | 'effort'>('search');
    const showShortcuts = ref(false);
    const selecting = ref(false);
    const savingFavorites = ref(false);
    const permissionOpen = ref(false);
    const draftLevel = ref<SelectableReasoningLevel>();
    const draftLevels = ref(new Map<number, SelectableReasoningLevel>());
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
            draftLevels.value.get(model.id) ??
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
    const speedShortcut = computed(() => availableShortcut('Mod+F'));
    const permissionShortcut = computed(() => availableShortcut('Mod+P', 'Alt+P'));
    const favoriteShortcut = computed(() => availableShortcut('Mod+S'));
    const permissionHighlight = ref<ToolPermissionMode>(props.data?.permissionMode ?? 'ask');
    const keyboardHelp = computed(() =>
        t('popup.modelDropdown.keyboardHelp', { modifier: isMac ? '⌘' : 'Ctrl' })
    );
    const fastKeyboardHelp = computed(() =>
        speedShortcut.value
            ? t('popup.modelDropdown.speed.shortcutHelp', {
                  shortcut: formatShortcutForDisplay(speedShortcut.value),
              })
            : t('popup.modelDropdown.speed.fast')
    );
    const permissionKeyboardHelp = computed(() =>
        permissionShortcut.value
            ? t('popup.modelDropdown.permissions.shortcutHelp', {
                  shortcut: formatShortcutForDisplay(permissionShortcut.value),
              })
            : t('popup.modelDropdown.permissions')
    );
    const keyboardHintRows = computed(() => {
        const hints: { id: string; keys: string[]; label: string }[] = [];
        if (showShortcuts.value) {
            if (props.onSpeedModeSelect && speedShortcut.value)
                hints.push({
                    id: 'speed',
                    keys: [formatShortcutForDisplay(speedShortcut.value)],
                    label: t('popup.modelDropdown.speed.fast'),
                });
            if (props.onPermissionModeSelect && permissionShortcut.value)
                hints.push({
                    id: 'permissions',
                    keys: [formatShortcutForDisplay(permissionShortcut.value)],
                    label: t('popup.modelDropdown.keyboardHint.permission'),
                });
            if (props.onFavoritesChange && favoriteShortcut.value)
                hints.push({
                    id: 'favorite',
                    keys: [formatShortcutForDisplay(favoriteShortcut.value)],
                    label: t('popup.modelDropdown.keyboardHint.favorite'),
                });
        } else if (models.value.length) {
            if (providers.value.length > 1)
                hints.push({
                    id: 'providers',
                    keys: ['Tab'],
                    label: t('popup.modelDropdown.keyboardHint.providers'),
                });
            hints.push({
                id: 'models',
                keys: ['↑', '↓'],
                label: t('popup.modelDropdown.keyboardHint.models'),
            });
            hints.push({
                id: 'select',
                keys: ['Enter'],
                label: t('popup.modelDropdown.keyboardHint.select'),
            });
        } else {
            hints.push({
                id: 'close',
                keys: ['Esc'],
                label: t('popup.modelDropdown.keyboardHint.close'),
            });
        }
        if (!hints.length) return [];
        if (hints.length <= 3) return [{ id: 'primary', hints }];
        const splitAt = Math.ceil(hints.length / 2);
        return [
            { id: 'first', hints: hints.slice(0, splitAt) },
            { id: 'second', hints: hints.slice(splitAt) },
        ];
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

    function availableShortcut(...shortcuts: string[]) {
        return shortcuts.find((shortcut) => !reservedShortcuts.value.has(shortcut)) ?? null;
    }

    function ariaShortcut(shortcut: string | null) {
        if (!shortcut) return undefined;
        return normalizeLocalShortcutString(shortcut)
            ?.split('+')
            .map((part) => (part === 'Mod' ? (isMac ? 'Meta' : 'Control') : part))
            .join('+');
    }

    function clearPreview() {
        draftLevel.value = undefined;
        previewPosition.value = undefined;
    }

    function rememberEffort(modelDbId: number, level: SelectableReasoningLevel) {
        draftLevels.value = new Map(draftLevels.value).set(modelDbId, level);
        void props.onModelEffortChange?.(modelDbId, level);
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

    function adjustHighlightedEffort(direction: -1 | 1) {
        const model = highlightedModel.value;
        const levels = model?.reasoningLevels ?? [];
        if (!model || levels.length < 2) return false;
        const currentLevel = draftLevel.value ?? savedLevel(model) ?? levels[0]!;
        const currentIndex = Math.max(0, levels.indexOf(currentLevel));
        const nextLevel = levels[currentIndex + direction];
        if (!nextLevel) return false;
        rememberEffort(model.id, nextLevel);
        preview(nextLevel);
        return true;
    }

    async function handleSelect(model: ModelDropdownItem, level = savedLevel(model), close = true) {
        if (selecting.value) return;
        selecting.value = true;
        try {
            if (!props.onModelSelect) throw new Error('Model selection callback is unavailable');
            if (level !== undefined) rememberEffort(model.id, level);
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
        permissionHighlight.value = mode;
        permissionOpen.value = false;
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
        keyboardTarget.value = 'search';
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

    function cycleProvider(backward: boolean) {
        const list = providers.value;
        const current = list.findIndex((provider) => provider.id === selectedProviderId.value);
        const next = list[cycleIndex(current, list.length, backward)];
        if (!next || next.id === selectedProviderId.value) return;
        setProviderFilter(next.id, backward);
        navigationMode.value = 'keyboard';
        keyboardTarget.value = 'model';
        void scrollToHighlighted();
    }

    function highlightedRow() {
        return modelListRef.value?.querySelector<HTMLElement>(
            `[data-model-id="${highlightedModel.value?.id}"]`
        );
    }

    async function scrollToHighlighted() {
        await nextTick();
        const row = highlightedRow();
        if (!row) return;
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
        keyboardTarget.value = 'search';
        void scrollToHighlighted();
    }

    function focusEditor() {
        searchInputRef.value?.focus({ preventScroll: true });
    }

    function keepEditorFocused(event: FocusEvent) {
        const search = searchInputRef.value?.$el.querySelector('input');
        if (event.target !== search) focusEditor();
    }

    function preventControlFocus(event: PointerEvent) {
        if (!(event.target instanceof Element)) return;
        if (event.target.closest('button, [role="menuitemradio"]')) event.preventDefault();
    }

    function hideShortcuts() {
        showShortcuts.value = false;
    }

    function handleKeyUp(event: KeyboardEvent) {
        if (event.key === shortcutModifier) hideShortcuts();
    }

    onMounted(() => {
        window.addEventListener('blur', hideShortcuts);
        focusEditor();
    });
    onBeforeUnmount(() => window.removeEventListener('blur', hideShortcuts));

    watch(permissionOpen, (opened) => {
        if (opened) permissionHighlight.value = props.data?.permissionMode ?? 'ask';
        else focusEditor();
    });
    watch(
        () => props.data?.permissionMode,
        (mode) => {
            if (!permissionOpen.value) permissionHighlight.value = mode ?? 'ask';
        }
    );

    function handlePermissionKeyDown(event: KeyboardEvent) {
        if (event.key === shortcutModifier) showShortcuts.value = true;
        if (handleShortcutAction(event)) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            permissionOpen.value = false;
            return;
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            event.stopPropagation();
            const index = TOOL_PERMISSION_MODES.indexOf(permissionHighlight.value);
            const nextIndex = cycleIndex(
                index,
                TOOL_PERMISSION_MODES.length,
                event.key === 'ArrowUp'
            );
            permissionHighlight.value = TOOL_PERMISSION_MODES[nextIndex]!;
            return;
        }
        if (event.key === 'Home' || event.key === 'End') {
            event.preventDefault();
            event.stopPropagation();
            permissionHighlight.value =
                TOOL_PERMISSION_MODES[event.key === 'Home' ? 0 : TOOL_PERMISSION_MODES.length - 1]!;
            return;
        }
        if (event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            void handlePermissionModeChange(permissionHighlight.value);
            return;
        }
        if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
            permissionOpen.value = false;
            return;
        }
        if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey) {
            event.preventDefault();
            event.stopPropagation();
            permissionOpen.value = false;
            if (!selecting.value && canCycleProvider(event.shiftKey)) cycleProvider(event.shiftKey);
            return;
        }
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') permissionOpen.value = false;
    }

    function handleShortcutAction(event: KeyboardEvent) {
        const speedPressed = props.onSpeedModeSelect && matchShortcut(speedShortcut.value, event);
        const permissionsPressed =
            props.onPermissionModeSelect && matchShortcut(permissionShortcut.value, event);
        const favoritePressed =
            props.onFavoritesChange && matchShortcut(favoriteShortcut.value, event);
        if (speedPressed || permissionsPressed || favoritePressed) {
            event.preventDefault();
            if (event.repeat) return;
            if (speedPressed) void toggleSpeedMode();
            else if (permissionsPressed) permissionOpen.value = !permissionOpen.value;
            else if (highlightedModel.value) void toggleFavorite(highlightedModel.value.id);
            return true;
        }
        const shortcut = rows.value.slice(0, 9).find((item) => matchShortcut(item.shortcut, event));
        if (!shortcut) return false;
        event.preventDefault();
        if (!event.repeat) {
            permissionOpen.value = false;
            void handleSelect(
                shortcut.model,
                shortcut.index === highlightedIndex.value ? draftLevel.value : undefined
            );
        }
        return true;
    }

    function handleKeyDown(event: KeyboardEvent) {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === shortcutModifier) {
            showShortcuts.value = true;
            return;
        }
        if (permissionOpen.value) {
            handlePermissionKeyDown(event);
            return;
        }
        if (handleShortcutAction(event)) return;
        if (event.key === 'Escape' || matchShortcut(props.data?.toggleShortcut, event)) {
            event.preventDefault();
            emit('close');
            return;
        }
        if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey) {
            event.preventDefault();
            if (!event.repeat && !selecting.value && canCycleProvider(event.shiftKey))
                cycleProvider(event.shiftKey);
            return;
        }
        if (selecting.value || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)
            return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            if (!models.value.length) return;
            event.preventDefault();
            const index = highlightedIndex.value;
            const next =
                keyboardTarget.value === 'search' && hasFilter.value
                    ? 0
                    : index + (event.key === 'ArrowDown' ? 1 : -1);
            highlight(Math.min(models.value.length - 1, Math.max(0, next)), 'keyboard');
            keyboardTarget.value = 'model';
            void scrollToHighlighted();
            return;
        }
        const model = highlightedModel.value;
        const levels = model?.reasoningLevels ?? [];
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            if (keyboardTarget.value !== 'search' && levels.length > 1) {
                event.preventDefault();
                keyboardTarget.value = 'effort';
                adjustHighlightedEffort(event.key === 'ArrowLeft' ? -1 : 1);
                return;
            }
            const input = event.target instanceof HTMLInputElement ? event.target : null;
            if (
                event.key === 'ArrowRight' &&
                keyboardTarget.value === 'search' &&
                input &&
                model &&
                input.selectionEnd === input.value.length &&
                levels.length > 1
            ) {
                event.preventDefault();
                navigationMode.value = 'keyboard';
                keyboardTarget.value = 'effort';
                preview(savedLevel(model));
            }
            return;
        }
        if (event.key === 'Enter') {
            event.preventDefault();
            if (model && !event.repeat)
                void handleSelect(
                    model,
                    keyboardTarget.value === 'effort' ? draftLevel.value : undefined
                );
        }
    }

    function handleOverlayShown() {
        resetHighlight();
        focusEditor();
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
        [
            hasFilter,
            () => models.value.length,
            () => providers.value.length,
            selectedProviderId,
            showShortcuts,
        ],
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
            class="model-dropdown-popover search-surface-elevated flex w-fit max-w-130 min-w-104 flex-col overflow-hidden rounded-panel font-serif text-text-primary"
            :style="{
                minHeight: `min(${MODEL_PICKER_MIN_HEIGHT}px, var(--search-overlay-max-height, ${MODEL_PICKER_MIN_HEIGHT}px))`,
                minWidth: 'min(26rem, var(--search-overlay-max-width, 100%))',
                maxHeight: 'min(24rem, var(--search-overlay-max-height, 24rem))',
                maxWidth: 'min(var(--search-overlay-max-width, 100%), 32.5rem)',
            }"
            @keydown="handleKeyDown"
            @keyup.capture="handleKeyUp"
            @focusout="hideShortcuts"
            @focusin.capture="keepEditorFocused"
            @pointerdown.capture="preventControlFocus"
        >
            <div ref="layoutRef" class="flex min-h-0 min-w-0 grow">
                <nav
                    v-if="!hasFilter && allModels.length"
                    class="flex w-13 shrink-0 flex-col items-center gap-1 pb-4"
                    data-provider-nav
                    aria-keyshortcuts="Tab Shift+Tab"
                    :aria-label="t('popup.modelDropdown.providers')"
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
                        <SearchField
                            ref="searchInputRef"
                            class="flex-1"
                            type="search"
                            :model-value="localSearchQuery"
                            :placeholder="t('popup.modelDropdown.searchPlaceholder')"
                            :aria-label="t('popup.modelDropdown.searchPlaceholder')"
                            :aria-description="keyboardHelp"
                            :aria-controls="listId"
                            @update:model-value="handleSearchInput"
                        />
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
                                :aria-keyshortcuts="ariaShortcut(speedShortcut)"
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
                            :keyboard-highlighted-value="permissionHighlight"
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
                                        :aria-keyshortcuts="ariaShortcut(permissionShortcut)"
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
                v-if="keyboardHintRows.length"
                data-keyboard-hints
                role="group"
                :aria-label="t('popup.modelDropdown.keyboardHints')"
                class="flex min-h-11 shrink-0 flex-wrap items-center gap-x-4 gap-y-2 bg-surface-neutral-soft px-5 py-2 text-xs leading-5 text-text-tertiary"
            >
                <div
                    v-for="row in keyboardHintRows"
                    :key="row.id"
                    :data-keyboard-hint-row="row.id"
                    class="flex w-full items-center justify-start gap-x-4"
                >
                    <span
                        v-for="hint in row.hints"
                        :key="hint.id"
                        :data-keyboard-hint="hint.id"
                        class="inline-flex items-center gap-1 whitespace-nowrap"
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
