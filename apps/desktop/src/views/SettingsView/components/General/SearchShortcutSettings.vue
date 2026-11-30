<script setup lang="ts">
    import AlertMessage from '@components/AlertMessage.vue';
    import AppIcon from '@components/AppIcon.vue';
    import SettingsRow from '@components/SettingsRow.vue';
    import { Tooltip } from '@components/ui/tooltip';
    import { storeToRefs } from 'pinia';
    import { computed, ref } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import { type ShortcutCaptureSystemKeyEvent } from '@/app/api/settings/events';
    import {
        getSearchKeybindingDefinition,
        isSearchKeybindingShortcutAllowed,
        SEARCH_KEYBINDING_DEFINITIONS,
        type SearchKeybindingActionId,
        type SearchKeybindings,
    } from '@/config/searchKeybindings';
    import { type MessageKey, type MessageParams, t } from '@/i18n';
    import { useSettingsStore } from '@/stores/settings';
    import {
        captureShortcutFromKeyboardEvent,
        findShortcutConflict,
        formatShortcutForDisplay,
        hasCommandModifier,
        isMacPlatform,
        isModifierlessFunctionShortcut,
        isReservedGlobalShortcut,
        isReservedLocalShortcut,
        isReservedLocalShortcutKey,
        MODIFIER_KEYS,
        normalizeLocalShortcutString,
    } from '@/utils/shortcuts';

    import {
        assembleSystemKeyShortcut,
        useCaptureInputFocus,
        useKeydownCaptureListener,
        useSystemKeyCaptureSubscription,
    } from '../../composables/useShortcutCapture';

    defineOptions({
        name: 'SettingsSearchShortcutSettings',
    });

    type SearchShortcutIconAction = 'clear' | 'restore';
    type SearchShortcutGroupId = 'session' | 'inputAndRequest' | 'window';

    interface SettingsSearchShortcutGroupRow {
        kind: 'configurable' | 'fixed';
        id: string;
        label: string;
        description?: string;
        displayValue: string;
        isCapturing?: boolean;
        hasError?: boolean;
        shortcutAction?: SearchShortcutIconAction;
        shortcutActionLabel?: string;
        fixedHint?: string;
    }

    const settingsStore = useSettingsStore();
    const { settings } = storeToRefs(settingsStore);

    const alertMessage = ref<InstanceType<typeof AlertMessage> | null>(null);
    const isSaving = ref(false);
    const activeSearchShortcutActionId = ref<SearchKeybindingActionId | null>(null);
    const captureDisplay = ref('');
    const searchShortcutErrorActionId = ref<SearchKeybindingActionId | null>(null);
    const shortcutCapturePrompt = computed(() => t('settings.general.shortcutCapturePrompt'));
    const { focusCaptureInput, clearCaptureSelection } = useCaptureInputFocus();
    function formatSearchShortcutForSettings(shortcut: string | null | undefined): string {
        const normalizedShortcut = normalizeLocalShortcutString(shortcut);
        return normalizedShortcut
            ? formatShortcutForDisplay(normalizedShortcut)
            : t('settings.general.noShortcut');
    }

    const fixedSearchShortcutRows = computed<
        Record<SearchShortcutGroupId, SettingsSearchShortcutGroupRow[]>
    >(() => ({
        session: [
            {
                kind: 'fixed',
                id: 'search.inputHistory.older',
                label: t('settings.general.fixedSearchActions.previousInputHistory'),
                description: t('settings.general.searchActionDescriptions.previousInputHistory'),
                displayValue: 'Up',
            },
            {
                kind: 'fixed',
                id: 'search.inputHistory.newer',
                label: t('settings.general.fixedSearchActions.nextInputHistory'),
                description: t('settings.general.searchActionDescriptions.nextInputHistory'),
                displayValue: 'Down',
            },
        ],
        inputAndRequest: [
            {
                kind: 'fixed',
                id: 'search.request.cancel',
                label: t('settings.general.searchActions.cancelRequest'),
                description: t('settings.general.searchActionDescriptions.cancelRequest'),
                displayValue: 'Esc',
            },
            {
                kind: 'fixed',
                id: 'search.newLine',
                label: t('settings.general.fixedSearchActions.newLine'),
                description: t('settings.general.searchActionDescriptions.newLine'),
                displayValue: 'Shift+Enter',
            },
        ],
        window: [],
    }));

    const searchShortcutRows = computed<SettingsSearchShortcutGroupRow[]>(() =>
        SEARCH_KEYBINDING_DEFINITIONS.map((definition) => {
            const currentShortcut = settings.value.searchKeybindings[definition.id];
            const isReadOnly = Boolean(definition.submitIntent);
            const isDefaultShortcut =
                normalizeLocalShortcutString(currentShortcut) ===
                normalizeLocalShortcutString(definition.defaultShortcut);
            const shortcutAction: SearchShortcutIconAction | undefined = isReadOnly
                ? undefined
                : isDefaultShortcut
                  ? 'clear'
                  : 'restore';

            return {
                ...definition,
                kind: isReadOnly ? 'fixed' : 'configurable',
                label: t(definition.labelKey),
                description: t(definition.descriptionKey),
                displayValue:
                    activeSearchShortcutActionId.value === definition.id
                        ? captureDisplay.value
                        : formatSearchShortcutForSettings(currentShortcut),
                isCapturing: activeSearchShortcutActionId.value === definition.id,
                hasError: searchShortcutErrorActionId.value === definition.id,
                shortcutAction,
                shortcutActionLabel:
                    shortcutAction === 'clear'
                        ? t('common.clear')
                        : shortcutAction === 'restore'
                          ? `${t('window.restore')} ${t('common.default')}`
                          : undefined,
                fixedHint: isReadOnly
                    ? t('settings.general.searchShortcuts.managedInGeneral')
                    : undefined,
            };
        })
    );

    const searchShortcutGroups = computed(() => {
        const rowById = new Map<string, SettingsSearchShortcutGroupRow>(
            searchShortcutRows.value.map((row) => [row.id, row] as const)
        );
        const groups: Array<{
            id: SearchShortcutGroupId;
            title: string;
            actionIds: SearchKeybindingActionId[];
        }> = [
            {
                id: 'session',
                title: t('settings.general.searchShortcutGroups.session'),
                actionIds: [
                    'search.history.open',
                    'search.session.new',
                    'search.session.reopenLastClosed',
                ],
            },
            {
                id: 'inputAndRequest',
                title: t('settings.general.searchShortcutGroups.inputAndRequest'),
                actionIds: [
                    'search.submit.queue',
                    'search.submit.priority',
                    'search.input.focus',
                    'search.model.toggle',
                    'search.quickSearch.toggleView',
                ],
            },
            {
                id: 'window',
                title: t('settings.general.searchShortcutGroups.window'),
                actionIds: ['search.window.pin', 'search.window.maximize', 'search.settings.open'],
            },
        ];

        return groups.map((group) => ({
            id: group.id,
            title: group.title,
            rows: [
                ...group.actionIds
                    .map((actionId) => rowById.get(actionId))
                    .filter((row): row is SettingsSearchShortcutGroupRow => Boolean(row)),
                ...fixedSearchShortcutRows.value[group.id],
            ],
        }));
    });

    function reportSearchShortcutError(
        actionId: SearchKeybindingActionId,
        messageKey: MessageKey,
        params?: MessageParams
    ) {
        searchShortcutErrorActionId.value = actionId;
        captureDisplay.value = formatSearchShortcutForSettings(
            settings.value.searchKeybindings[actionId]
        );
        alertMessage.value?.error(t(messageKey, params), 3000);
    }

    const captureSearchShortcut = (event: KeyboardEvent) => {
        const actionId = activeSearchShortcutActionId.value;
        if (!actionId || isSaving.value) {
            return;
        }

        if (isReservedLocalShortcutKey(event.key, event.code)) {
            return;
        }

        const captured = captureShortcutFromKeyboardEvent(event);
        if (!captured) {
            if (MODIFIER_KEYS.has(event.key)) {
                return;
            }

            event.preventDefault();
            event.stopPropagation();

            if (!isMacPlatform() && event.metaKey) {
                alertMessage.value?.warning(t('settings.general.winKeyUnsupported'), 3000);
                return;
            }

            reportSearchShortcutError(
                actionId,
                'settings.general.searchShortcuts.errors.unsupported'
            );

            return;
        }

        event.preventDefault();
        event.stopPropagation();

        searchShortcutErrorActionId.value = null;
        captureDisplay.value = captured.displayShortcut;
        void confirmCapturedSearchShortcut(actionId, captured.shortcut);
    };

    const handleSystemKeyCapture = (payload: ShortcutCaptureSystemKeyEvent) => {
        const actionId = activeSearchShortcutActionId.value;
        if (!actionId || isSaving.value) {
            return;
        }

        const shortcut = assembleSystemKeyShortcut(payload, {
            primaryLabel: isMacPlatform() ? 'Ctrl' : 'Mod',
        });
        if (!shortcut) {
            reportSearchShortcutError(
                actionId,
                'settings.general.searchShortcuts.errors.unsupported'
            );

            return;
        }

        searchShortcutErrorActionId.value = null;
        captureDisplay.value = formatShortcutForDisplay(shortcut);
        void confirmCapturedSearchShortcut(actionId, shortcut);
    };

    async function saveSearchShortcut(
        actionId: SearchKeybindingActionId,
        shortcut: string | null
    ): Promise<boolean> {
        const normalizedShortcut =
            shortcut === null ? null : normalizeLocalShortcutString(shortcut);

        if (shortcut !== null && !normalizedShortcut) {
            reportSearchShortcutError(
                actionId,
                'settings.general.searchShortcuts.errors.unsupported'
            );

            return false;
        }

        if (normalizedShortcut) {
            const definition = getSearchKeybindingDefinition(actionId);
            const allowsModifierlessFunctionShortcut =
                definition.allowModifierlessFunctionShortcut &&
                isModifierlessFunctionShortcut(normalizedShortcut);
            const isAllowed = isSearchKeybindingShortcutAllowed(definition, normalizedShortcut);

            if (!isAllowed) {
                if (
                    !hasCommandModifier(normalizedShortcut) &&
                    !allowsModifierlessFunctionShortcut
                ) {
                    reportSearchShortcutError(
                        actionId,
                        'settings.general.searchShortcuts.errors.modifierRequired'
                    );
                } else if (isReservedGlobalShortcut(normalizedShortcut)) {
                    reportSearchShortcutError(
                        actionId,
                        'settings.general.searchShortcuts.errors.systemReserved'
                    );
                } else if (isReservedLocalShortcut(normalizedShortcut)) {
                    reportSearchShortcutError(
                        actionId,
                        'settings.general.searchShortcuts.errors.reserved'
                    );
                } else {
                    reportSearchShortcutError(
                        actionId,
                        'settings.general.searchShortcuts.errors.unsupported'
                    );
                }

                return false;
            }

            const conflictActionId = findShortcutConflict(
                normalizedShortcut,
                SEARCH_KEYBINDING_DEFINITIONS.map((definition) => ({
                    id: definition.id,
                    shortcut: settings.value.searchKeybindings[definition.id],
                })),
                actionId
            );
            if (conflictActionId) {
                reportSearchShortcutError(
                    actionId,
                    'settings.general.searchShortcuts.errors.duplicate',
                    {
                        action: t(getSearchKeybindingDefinition(conflictActionId).labelKey),
                    }
                );

                return false;
            }

            const comparableGlobalShortcut = normalizeLocalShortcutString(
                settings.value.globalShortcut
            );
            if (comparableGlobalShortcut && comparableGlobalShortcut === normalizedShortcut) {
                reportSearchShortcutError(
                    actionId,
                    'settings.general.searchShortcuts.errors.globalConflict'
                );

                return false;
            }
        }

        isSaving.value = true;
        searchShortcutErrorActionId.value = null;
        try {
            const nextShortcuts: SearchKeybindings = {
                ...settings.value.searchKeybindings,
                [actionId]: normalizedShortcut,
            };
            await settingsStore.updateSearchKeybindings(nextShortcuts);

            alertMessage.value?.success(t('common.saved'), 2000);
            return true;
        } catch (error) {
            log.error('Failed to save search shortcut:', error);
            searchShortcutErrorActionId.value = actionId;
            captureDisplay.value = formatSearchShortcutForSettings(
                settings.value.searchKeybindings[actionId]
            );
            alertMessage.value?.error(
                error instanceof Error && error.message
                    ? error.message
                    : t('settings.general.saveSettingsFailed'),
                3000
            );

            return false;
        } finally {
            isSaving.value = false;
        }
    }

    function startSearchShortcutCapture(row: SettingsSearchShortcutGroupRow) {
        if (row.kind !== 'configurable' || isSaving.value) {
            return;
        }

        activeSearchShortcutActionId.value = row.id as SearchKeybindingActionId;
        searchShortcutErrorActionId.value = null;
        captureDisplay.value = shortcutCapturePrompt.value;
    }

    function focusSearchShortcutInput(event: MouseEvent, row: SettingsSearchShortcutGroupRow) {
        if (row.kind !== 'configurable') {
            return;
        }

        focusCaptureInput(event);
    }

    async function confirmCapturedSearchShortcut(
        actionId: SearchKeybindingActionId,
        shortcut: string
    ) {
        if (activeSearchShortcutActionId.value !== actionId || isSaving.value) {
            return;
        }

        const unchanged =
            normalizeLocalShortcutString(shortcut) ===
            normalizeLocalShortcutString(settings.value.searchKeybindings[actionId]);
        if (
            (unchanged || (await saveSearchShortcut(actionId, shortcut))) &&
            activeSearchShortcutActionId.value === actionId
        ) {
            activeSearchShortcutActionId.value = null;
        }
    }

    function stopSearchShortcutCapture(row: SettingsSearchShortcutGroupRow) {
        if (activeSearchShortcutActionId.value === row.id) {
            activeSearchShortcutActionId.value = null;
        }
    }

    async function handleSearchShortcutIconAction(row: SettingsSearchShortcutGroupRow) {
        if (row.kind !== 'configurable' || !row.shortcutAction || isSaving.value) {
            return;
        }

        stopSearchShortcutCapture(row);
        const actionId = row.id as SearchKeybindingActionId;
        await saveSearchShortcut(
            actionId,
            row.shortcutAction === 'clear'
                ? null
                : getSearchKeybindingDefinition(actionId).defaultShortcut
        );
    }

    useKeydownCaptureListener(
        computed(() => activeSearchShortcutActionId.value !== null),
        captureSearchShortcut
    );

    useSystemKeyCaptureSubscription(handleSystemKeyCapture, (error) => {
        log.error('Failed to subscribe to search shortcut system key event:', error);
    });
</script>

<template>
    <AlertMessage ref="alertMessage" />

    <section v-for="group in searchShortcutGroups" :key="group.title" class="space-y-4">
        <h2 class="settings-section-title">
            {{ group.title }}
        </h2>
        <div class="settings-row-group divide-y divide-border">
            <SettingsRow
                v-for="row in group.rows"
                :key="row.id"
                :data-settings-search-target="row.id"
                control-width="220"
                :label="row.label"
                :description="row.description"
                :label-attrs="{ 'data-testid': 'settings-general-row-label' }"
            >
                <div class="relative w-full">
                    <Tooltip
                        v-if="row.kind === 'fixed'"
                        as-child
                        :text="
                            row.fixedHint ?? t('settings.general.searchShortcuts.fixedUnavailable')
                        "
                    >
                        <div
                            :data-testid="`settings-search-shortcut-input-${row.id}`"
                            tabindex="-1"
                            class="flex min-h-9 w-full items-center justify-center rounded-control border border-transparent bg-surface-sunken px-9 py-2 text-center text-xs text-text-heading select-none focus:outline-none"
                        >
                            {{ row.displayValue }}
                        </div>
                    </Tooltip>
                    <input
                        v-else
                        :value="row.displayValue"
                        :data-testid="`settings-search-shortcut-input-${row.id}`"
                        type="text"
                        readonly
                        :class="[
                            'shortcut-capture-input w-full rounded-control border px-9 py-2 text-center text-xs shadow-none [box-shadow:none] transition-colors select-none focus:shadow-none focus:[box-shadow:none] focus:outline-none',
                            row.hasError
                                ? 'border-border-danger bg-status-danger-surface text-status-danger'
                                : row.isCapturing
                                  ? 'border-transparent border-b-focus bg-surface-sunken text-text-heading'
                                  : 'border-transparent bg-surface-sunken text-text-heading hover:bg-surface-active',
                            isSaving
                                ? 'cursor-wait opacity-50'
                                : row.shortcutAction
                                  ? 'cursor-pointer'
                                  : 'cursor-default',
                        ]"
                        :disabled="isSaving"
                        :placeholder="t('settings.general.shortcutPlaceholder')"
                        tabindex="0"
                        @mousedown="focusSearchShortcutInput($event, row)"
                        @select="clearCaptureSelection"
                        @dragstart.prevent
                        @focus="startSearchShortcutCapture(row)"
                        @blur="stopSearchShortcutCapture(row)"
                    />
                    <Tooltip v-if="row.shortcutAction" as-child :text="row.shortcutActionLabel">
                        <button
                            type="button"
                            class="absolute top-1/2 right-2.5 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-text-tertiary transition-colors hover:bg-surface-hover hover:text-text-heading disabled:cursor-not-allowed disabled:opacity-50"
                            :disabled="isSaving"
                            :aria-label="row.shortcutActionLabel"
                            :data-testid="`settings-search-shortcut-action-${row.id}`"
                            :data-shortcut-action="row.shortcutAction"
                            @mousedown.prevent
                            @click="handleSearchShortcutIconAction(row)"
                        >
                            <AppIcon
                                :name="row.shortcutAction === 'clear' ? 'x' : 'undo'"
                                class="h-4 w-4"
                            />
                        </button>
                    </Tooltip>
                </div>
            </SettingsRow>
        </div>
    </section>
</template>

<style scoped>
    .shortcut-capture-input {
        caret-color: transparent;
        user-select: none;
        -webkit-user-select: none;
        -moz-user-select: none;
        -ms-user-select: none;
    }

    .shortcut-capture-input::selection {
        background: transparent;
    }

    .shortcut-capture-input::-moz-selection {
        background: transparent;
    }
</style>
