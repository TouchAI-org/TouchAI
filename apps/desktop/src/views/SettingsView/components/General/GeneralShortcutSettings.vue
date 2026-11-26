<script setup lang="ts">
    import AlertMessage from '@components/AlertMessage.vue';
    import AppIcon from '@components/AppIcon.vue';
    import CustomSelect from '@components/CustomSelect.vue';
    import { Tooltip } from '@components/ui/tooltip';
    import { storeToRefs } from 'pinia';
    import { computed, onMounted, ref, watch } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import { type ShortcutCaptureSystemKeyEvent } from '@/app/api/settings/events';
    import { notify } from '@/app/api/windows/notifications';
    import { useSettingsWindowApi } from '@/app/api/windows/presentation';
    import {
        getSearchKeybindingDefinition,
        SEARCH_KEYBINDING_DEFINITIONS,
    } from '@/config/searchKeybindings';
    import { t } from '@/i18n';
    import { useSettingsStore } from '@/stores/settings';
    import {
        captureShortcutFromKeyboardEvent,
        findShortcutConflict,
        formatShortcutForDisplay,
        hasCommandModifier,
        isMacPlatform,
        isReservedGlobalShortcut,
        isReservedLocalShortcutKey,
        normalizeLocalShortcutString,
    } from '@/utils/shortcuts';

    import {
        assembleSystemKeyShortcut,
        useCaptureInputFocus,
        useKeydownCaptureListener,
        useSystemKeyCaptureSubscription,
    } from '../../composables/useShortcutCapture';

    defineOptions({
        name: 'SettingsGeneralShortcutSettings',
    });

    const settingsWindow = useSettingsWindowApi();
    const settingsStore = useSettingsStore();
    const { settings } = storeToRefs(settingsStore);

    const alertMessage = ref<InstanceType<typeof AlertMessage> | null>(null);
    const isSaving = ref(false);
    const isCapturing = ref(false);
    const displayShortcut = ref('');
    const shortcutCapturePrompt = computed(() => t('settings.general.shortcutCapturePrompt'));
    const { focusCaptureInput, clearCaptureSelection } = useCaptureInputFocus();
    const shortcutRegistrationFailed = ref(false);
    const showGlobalShortcutPresetMenu = ref(false);
    const globalShortcutPresetOptions = computed(() => {
        const shortcuts = isMacPlatform()
            ? ['Option+Space', 'Option+Shift+Space']
            : ['Alt+Space', 'Ctrl+Space'];

        return shortcuts.map((shortcut) => ({
            label: shortcut,
            value: shortcut,
        }));
    });

    function consumeShortcutCaptureEvent(event: KeyboardEvent) {
        event.preventDefault();
        event.stopPropagation();
    }

    const captureShortcut = (event: KeyboardEvent) => {
        if (!isCapturing.value) {
            return;
        }

        if (isReservedLocalShortcutKey(event.key, event.code)) {
            return;
        }

        const captured = captureShortcutFromKeyboardEvent(event);
        if (!captured) {
            if (!isMacPlatform() && event.metaKey) {
                consumeShortcutCaptureEvent(event);
                alertMessage.value?.warning(t('settings.general.winKeyUnsupported'), 3000);
            }
            return;
        }

        if (!hasCommandModifier(captured.shortcut)) {
            consumeShortcutCaptureEvent(event);
            alertMessage.value?.warning(
                t('settings.general.searchShortcuts.errors.modifierRequired'),
                3000
            );
            return;
        }

        consumeShortcutCaptureEvent(event);
        displayShortcut.value = captured.displayShortcut;
        showGlobalShortcutPresetMenu.value = false;
        void confirmCapturedShortcut(captured.displayShortcut);
    };

    const handleSystemKeyCapture = (payload: ShortcutCaptureSystemKeyEvent) => {
        if (!isCapturing.value) {
            return;
        }

        const shortcut = assembleSystemKeyShortcut(payload, { primaryLabel: 'Ctrl' });
        if (!shortcut || !hasCommandModifier(shortcut)) {
            return;
        }

        displayShortcut.value = formatShortcutForDisplay(shortcut);
        showGlobalShortcutPresetMenu.value = false;
        void confirmCapturedShortcut(displayShortcut.value);
    };

    const startCapture = () => {
        isCapturing.value = true;
        displayShortcut.value = shortcutCapturePrompt.value;
        showGlobalShortcutPresetMenu.value = true;
    };

    const confirmCapturedShortcut = async (shortcut: string) => {
        if (!isCapturing.value) {
            return;
        }

        isCapturing.value = false;
        showGlobalShortcutPresetMenu.value = false;

        if (
            normalizeLocalShortcutString(shortcut) ===
            normalizeLocalShortcutString(settings.value.globalShortcut)
        ) {
            displayShortcut.value = formatShortcutForDisplay(settings.value.globalShortcut);
            return;
        }

        await saveNewShortcut(shortcut);
    };

    const stopCapture = () => {
        if (!isCapturing.value) {
            return;
        }

        isCapturing.value = false;
        showGlobalShortcutPresetMenu.value = false;
        displayShortcut.value = formatShortcutForDisplay(settings.value.globalShortcut);
    };

    const handleGlobalShortcutPresetOpenChange = (open: boolean) => {
        if (isSaving.value) {
            return;
        }

        if (open) {
            startCapture();
            return;
        }

        stopCapture();
    };

    const saveNewShortcut = async (newShortcut: string) => {
        if (isReservedGlobalShortcut(newShortcut)) {
            displayShortcut.value = formatShortcutForDisplay(settings.value.globalShortcut);
            alertMessage.value?.warning(t('settings.general.globalShortcutReservedOnMac'), 4000);
            return;
        }

        const conflictActionId = findShortcutConflict(
            newShortcut,
            SEARCH_KEYBINDING_DEFINITIONS.map((definition) => ({
                id: definition.id,
                shortcut: settings.value.searchKeybindings[definition.id],
            }))
        );
        if (conflictActionId) {
            displayShortcut.value = formatShortcutForDisplay(settings.value.globalShortcut);
            alertMessage.value?.error(
                t('settings.general.searchShortcuts.errors.duplicate', {
                    action: t(getSearchKeybindingDefinition(conflictActionId).labelKey),
                }),
                3000
            );
            return;
        }

        isSaving.value = true;

        try {
            await settingsStore.updateGlobalShortcut(newShortcut);
            shortcutRegistrationFailed.value = false;
            displayShortcut.value = formatShortcutForDisplay(newShortcut);
            alertMessage.value?.success(t('settings.general.shortcutSaved'), 3000);
        } catch (error) {
            log.error('Failed to save shortcut:', error);
            const errorMessage =
                error instanceof Error && error.message
                    ? error.message
                    : t('settings.general.saveShortcutFailed');
            notify({
                title: t('notification.shortcutRegistrationFailed.title'),
                body: errorMessage,
            });
            alertMessage.value?.error(errorMessage, 4000);
            displayShortcut.value = formatShortcutForDisplay(settings.value.globalShortcut);
            // A rejected save does not mean the shortcut that remained active is
            // unregistered. Re-read the native status instead of conflating the two.
            await refreshShortcutRegistrationStatus();
        } finally {
            isSaving.value = false;
        }
    };

    const useSuggestedShortcut = async (shortcut: string) => {
        if (isSaving.value) {
            return;
        }

        showGlobalShortcutPresetMenu.value = false;
        if (isCapturing.value) {
            isCapturing.value = false;
        }

        await saveNewShortcut(shortcut);
    };

    useKeydownCaptureListener(isCapturing, captureShortcut, { capture: true });

    watch(
        () => settings.value.globalShortcut,
        (shortcut) => {
            if (!isCapturing.value && !shortcutRegistrationFailed.value) {
                displayShortcut.value = formatShortcutForDisplay(shortcut);
            }
        }
    );

    const refreshShortcutRegistrationStatus = async () => {
        try {
            const [failed, error] = await settingsWindow.getShortcutStatus();
            shortcutRegistrationFailed.value = failed;
            if (failed) {
                log.warn('[GeneralView] Shortcut registration failed:', error);
            }
        } catch (error) {
            log.warn('[GeneralView] Failed to read shortcut registration status:', error);
        }
    };

    const loadSettings = async () => {
        try {
            await settingsStore.initialize();
            displayShortcut.value = formatShortcutForDisplay(settings.value.globalShortcut);
            await refreshShortcutRegistrationStatus();
        } catch (error) {
            log.error('Failed to load settings:', error);
            alertMessage.value?.error(t('settings.general.loadSettingsFailed'), 3000);
        }
    };

    onMounted(loadSettings);

    useSystemKeyCaptureSubscription(handleSystemKeyCapture, (error) => {
        log.error('Failed to subscribe to system key capture event:', error);
    });
</script>

<template>
    <AlertMessage ref="alertMessage" />

    <div data-testid="settings-general-shortcut-section">
        <div
            data-testid="settings-general-card-shortcut"
            class="settings-row-group divide-y divide-border overflow-visible"
        >
            <div
                data-settings-search-target="activation-shortcut"
                class="grid min-w-0 gap-4 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_360px] sm:items-center"
            >
                <label
                    data-testid="settings-general-row-label"
                    class="text-compact leading-6 font-normal text-text-heading"
                >
                    <div>{{ t('settings.general.activationShortcut') }}</div>
                    <div class="text-[12px] leading-5 text-text-tertiary">
                        {{ t('settings.general.activationShortcutDescription') }}
                    </div>
                </label>
                <div class="min-w-0 justify-self-end">
                    <div
                        data-testid="settings-shortcut-control-row"
                        class="flex min-w-0 items-center justify-end text-caption"
                    >
                        <div data-testid="settings-general-control" class="w-[220px]">
                            <div
                                data-testid="settings-general-shortcut-input-wrap"
                                class="relative ml-auto w-[220px] shrink-0"
                            >
                                <CustomSelect
                                    :model-value="displayShortcut"
                                    :options="globalShortcutPresetOptions"
                                    :open="showGlobalShortcutPresetMenu"
                                    :display-label="displayShortcut"
                                    :disabled="isSaving"
                                    trigger-as="div"
                                    content-test-id="settings-global-shortcut-preset-menu"
                                    option-test-id-prefix="settings-global-shortcut-preset-"
                                    disable-portal
                                    protect-option-text
                                    @update:open="handleGlobalShortcutPresetOpenChange"
                                    @update:model-value="useSuggestedShortcut"
                                >
                                    <template #trigger>
                                        <input
                                            v-model="displayShortcut"
                                            data-testid="settings-global-shortcut-input"
                                            type="text"
                                            readonly
                                            class="shortcut-capture-input min-w-0 flex-1 bg-transparent text-center text-[12px] outline-none select-none"
                                            :disabled="isSaving"
                                            :placeholder="t('settings.general.shortcutPlaceholder')"
                                            @pointerdown.stop
                                            @mousedown="focusCaptureInput"
                                            @select="clearCaptureSelection"
                                            @dragstart.prevent
                                            @keydown.capture="captureShortcut"
                                            @click.stop
                                            @focus="startCapture"
                                        />
                                    </template>
                                </CustomSelect>
                                <Tooltip
                                    v-if="shortcutRegistrationFailed"
                                    as-child
                                    :text="t('settings.general.shortcutRegistrationFailed')"
                                >
                                    <span
                                        data-testid="settings-shortcut-occupied-indicator"
                                        class="absolute top-1/2 right-8 flex h-4 w-4 -translate-y-1/2 items-center justify-center text-status-danger"
                                    >
                                        <AppIcon name="exclamation-triangle" class="h-3.5 w-3.5" />
                                    </span>
                                </Tooltip>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    </div>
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
