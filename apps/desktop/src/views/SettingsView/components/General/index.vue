<script setup lang="ts">
    import CustomSelect from '@components/CustomSelect.vue';
    import SettingsRow from '@components/SettingsRow.vue';
    import { NumberInput } from '@components/ui/input';
    import PermissionModePicker from '@components/ui/permission-mode-picker/PermissionModePicker.vue';
    import { Switch } from '@components/ui/switch';
    import { useAlert } from '@composables/useAlert';
    import { storeToRefs } from 'pinia';
    import { computed, onMounted, ref, watch } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import {
        type ComputerUseSettings,
        useComputerAdministrationApi,
    } from '@/app/api/tools/computer';
    import { CONVERSATION_FONT_SIZE } from '@/config/conversationFontSize';
    import type { ToolPermissionMode } from '@/config/permissions';
    import { type SearchWindowSizePreset } from '@/config/searchWindow';
    import { type AppLocale, LOCALE_LABELS, SUPPORTED_LOCALES, t } from '@/i18n';
    import { type OutputScrollBehavior, useSettingsStore } from '@/stores/settings';
    import { formatShortcutForDisplay, normalizeLocalShortcutString } from '@/utils/shortcuts';

    import MotionSettingsSection from './MotionSettingsSection.vue';
    import UpdateAvailableBadge from './UpdateAvailableBadge.vue';
    import UpdateSettingsSection from './UpdateSettingsSection.vue';

    defineOptions({
        name: 'SettingsGeneralSection',
    });

    const emit = defineEmits<{
        (event: 'show-update-settings'): void;
    }>();

    const settingsStore = useSettingsStore();
    const computerAdministration = useComputerAdministrationApi();
    const { settings } = storeToRefs(settingsStore);
    const computerSettings = ref<ComputerUseSettings | null>(null);
    const isSavingForegroundAccess = ref(false);

    const outputScrollBehaviorOptions = computed(
        (): Array<{
            value: OutputScrollBehavior;
            label: string;
            description: string;
        }> => [
            {
                value: 'auto',
                label: t('settings.general.outputScroll.auto'),
                description: t('settings.general.outputScroll.autoDescription'),
            },
            {
                value: 'follow_output',
                label: t('settings.general.outputScroll.follow'),
                description: t('settings.general.outputScroll.followDescription'),
            },
            {
                value: 'stay_position',
                label: t('settings.general.outputScroll.stay'),
                description: t('settings.general.outputScroll.stayDescription'),
            },
            {
                value: 'jump_to_top',
                label: t('settings.general.outputScroll.jumpToTop'),
                description: t('settings.general.outputScroll.jumpToTopDescription'),
            },
        ]
    );

    type SendShortcut = 'Enter' | 'Mod+Enter';

    const sendShortcutOptions = computed<Array<{ value: SendShortcut; label: string }>>(() => [
        { value: 'Enter', label: formatShortcutForDisplay('Enter') },
        { value: 'Mod+Enter', label: formatShortcutForDisplay('Mod+Enter') },
    ]);
    const selectedSendShortcut = computed<SendShortcut>(() =>
        normalizeLocalShortcutString(settings.value.searchKeybindings['search.submit.queue']) ===
        'Mod+Enter'
            ? 'Mod+Enter'
            : 'Enter'
    );
    const isSavingSendShortcut = ref(false);

    const searchWindowSizeOptions = computed(
        (): Array<{
            value: SearchWindowSizePreset;
            label: string;
        }> => [
            { value: 'small', label: t('settings.general.size.small') },
            { value: 'normal', label: t('settings.general.size.normal') },
            { value: 'large', label: t('settings.general.size.large') },
        ]
    );

    const languageOptions: Array<{
        value: AppLocale;
        label: string;
    }> = SUPPORTED_LOCALES.map((value) => ({
        value,
        label: LOCALE_LABELS[value],
    }));

    const pendingLanguage = ref<AppLocale>(settings.value.language);
    const alertMessage = useAlert();
    const updateSettingsSection = ref<InstanceType<typeof UpdateSettingsSection> | null>(null);

    async function checkAndOpenUpdates() {
        await updateSettingsSection.value?.checkAndOpenUpdates('settings-open');
    }

    defineExpose({ checkAndOpenUpdates });

    watch(
        () => settings.value.language,
        (language) => {
            pendingLanguage.value = language;
        },
        { immediate: true }
    );

    const loadSettings = async () => {
        try {
            await settingsStore.initialize();
            await settingsStore.refreshStartOnBoot();
            computerSettings.value = await computerAdministration.loadSettings();
        } catch (error) {
            log.error('Failed to load settings:', error);
            alertMessage.error(t('settings.general.loadSettingsFailed'), 3000);
        }
    };

    const saveStartOnBoot = async () => {
        try {
            await settingsStore.updateStartOnBoot(settings.value.startOnBoot);
        } catch (error) {
            log.error('Failed to save start_on_boot setting:', error);
            alertMessage.error(t('settings.general.saveStartOnBootFailed'), 3000);
        }
    };

    const saveStartMinimized = async () => {
        try {
            await settingsStore.updateStartMinimized(settings.value.startMinimized);
        } catch (error) {
            log.error('Failed to save start_minimized setting:', error);
            alertMessage.error(t('settings.general.saveSettingsFailed'), 3000);
        }
    };

    async function saveConversationFontSize(size: number) {
        if (size === settings.value.conversationFontSize) return;
        try {
            await settingsStore.updateConversationFontSize(size);
        } catch (error) {
            log.error('Failed to save conversation font size:', error);
            alertMessage.error(t('settings.general.saveSettingsFailed'), 3000);
        }
    }

    const saveOutputScrollBehavior = async () => {
        try {
            await settingsStore.updateOutputScrollBehavior(settings.value.outputScrollBehavior);
            alertMessage.success(t('common.saved'), 2000);
        } catch (error) {
            log.error('Failed to save output_scroll_behavior setting:', error);
            alertMessage.error(t('settings.general.saveSettingsFailed'), 3000);
        }
    };

    const saveSendShortcut = async (shortcut: SendShortcut) => {
        if (isSavingSendShortcut.value) {
            return;
        }

        const priorityShortcut: SendShortcut = shortcut === 'Enter' ? 'Mod+Enter' : 'Enter';
        const currentQueueShortcut = normalizeLocalShortcutString(
            settings.value.searchKeybindings['search.submit.queue']
        );
        const currentPriorityShortcut = normalizeLocalShortcutString(
            settings.value.searchKeybindings['search.submit.priority']
        );
        if (currentQueueShortcut === shortcut && currentPriorityShortcut === priorityShortcut) {
            return;
        }

        isSavingSendShortcut.value = true;
        try {
            await settingsStore.updateSearchKeybindings({
                ...settings.value.searchKeybindings,
                'search.submit.queue': shortcut,
                'search.submit.priority': priorityShortcut,
            });
            alertMessage.success(t('common.saved'), 2000);
        } catch (error) {
            log.error('Failed to save send shortcut:', error);
            alertMessage.error(t('settings.general.saveSettingsFailed'), 3000);
        } finally {
            isSavingSendShortcut.value = false;
        }
    };

    const saveSearchWindowSizePreset = async (preset: SearchWindowSizePreset) => {
        try {
            await settingsStore.updateSearchWindowSizePreset(preset);

            alertMessage.success(t('settings.general.searchWindowSizeUpdated'), 2000);
        } catch (error) {
            log.error('Failed to save search window size preset:', error);
            alertMessage.error(t('settings.general.saveSearchWindowSizeFailed'), 3000);
        }
    };

    const saveLanguage = async (language: AppLocale) => {
        try {
            await settingsStore.updateLanguage(language);
            pendingLanguage.value = settings.value.language;
            alertMessage.success(t('common.saved'), 2000);
        } catch (error) {
            log.error('Failed to save language setting:', error);
            alertMessage.error(t('settings.general.saveLanguageFailed'), 3000);
            pendingLanguage.value = settings.value.language;
        }
    };

    const saveDefaultPermissionMode = async (mode: ToolPermissionMode) => {
        try {
            await settingsStore.updateDefaultPermissionMode(mode);
            alertMessage.success(t('common.saved'), 2000);
        } catch (error) {
            log.error('Failed to save default permission mode:', error);
            alertMessage.error(t('settings.general.saveSettingsFailed'), 3000);
        }
    };

    const saveForegroundAccess = async (enabled: boolean) => {
        const previous = computerSettings.value;
        if (!previous || isSavingForegroundAccess.value) return;

        computerSettings.value = { ...previous, allowForeground: enabled };
        isSavingForegroundAccess.value = true;
        try {
            computerSettings.value = await computerAdministration.saveSettings({
                allowForeground: enabled,
            });
        } catch (error) {
            computerSettings.value = previous;
            log.error('Failed to save foreground access:', error);
            alertMessage.error(t('settings.general.saveSettingsFailed'), 3000);
        } finally {
            isSavingForegroundAccess.value = false;
        }
    };

    onMounted(async () => {
        await loadSettings();
    });
</script>

<template>
    <div class="settings-page" data-testid="settings-general-section">
        <div data-testid="settings-general-layout" class="settings-section-stack">
            <header class="settings-page-header flex flex-wrap items-center justify-between gap-3">
                <h1 class="settings-page-title">{{ t('settings.nav.general.label') }}</h1>
                <UpdateAvailableBadge @click="emit('show-update-settings')" />
            </header>

            <section class="space-y-4">
                <h2 class="settings-section-title">
                    {{ t('settings.general.startupAndWindow') }}
                </h2>

                <div
                    data-testid="settings-general-card-launch"
                    class="settings-row-group divide-y divide-border/70"
                >
                    <SettingsRow
                        data-settings-search-target="start-on-boot"
                        control-width="auto"
                        :label="t('settings.general.startOnBoot')"
                        :label-attrs="{ 'data-testid': 'settings-general-row-label' }"
                    >
                        <Switch
                            size="lg"
                            :model-value="settings.startOnBoot"
                            @update:model-value="
                                settings.startOnBoot = !settings.startOnBoot;
                                saveStartOnBoot();
                            "
                        />
                    </SettingsRow>

                    <SettingsRow
                        data-settings-search-target="start-minimized"
                        control-width="auto"
                        :label="t('settings.general.startMinimized')"
                        :label-attrs="{ 'data-testid': 'settings-general-row-label' }"
                    >
                        <Switch
                            size="lg"
                            data-testid="settings-start-minimized-toggle"
                            :model-value="settings.startMinimized"
                            @update:model-value="
                                settings.startMinimized = !settings.startMinimized;
                                saveStartMinimized();
                            "
                        />
                    </SettingsRow>

                    <SettingsRow
                        data-settings-search-target="window-size"
                        control-width="180"
                        label-as="label"
                        label-class="block"
                        :label="t('settings.general.windowSize')"
                        :label-attrs="{ 'data-testid': 'settings-general-row-label' }"
                        control-class="ml-auto w-[180px]"
                        :control-attrs="{ 'data-testid': 'settings-general-control' }"
                    >
                        <CustomSelect
                            v-model="settings.searchWindowSizePreset"
                            :options="searchWindowSizeOptions"
                            @update:model-value="saveSearchWindowSizePreset"
                        />
                    </SettingsRow>
                </div>
            </section>

            <section class="space-y-4">
                <h2 class="settings-section-title">
                    {{ t('settings.general.conversationExperience') }}
                </h2>

                <div
                    data-testid="settings-general-card-conversation"
                    class="settings-row-group divide-y divide-border/70"
                >
                    <SettingsRow
                        data-settings-search-target="send-shortcut"
                        control-width="180"
                        label-as="label"
                        label-for="settings-send-shortcut"
                        label-class="block"
                        :label="t('settings.general.sendShortcut')"
                        :label-attrs="{ 'data-testid': 'settings-general-row-label' }"
                        control-class="ml-auto w-[180px]"
                        :control-attrs="{ 'data-testid': 'settings-general-control' }"
                    >
                        <CustomSelect
                            id="settings-send-shortcut"
                            :model-value="selectedSendShortcut"
                            :options="sendShortcutOptions"
                            :disabled="isSavingSendShortcut"
                            protect-option-text
                            trigger-test-id="settings-send-shortcut-trigger"
                            content-test-id="settings-send-shortcut-content"
                            option-test-id-prefix="settings-send-shortcut-option-"
                            @update:model-value="saveSendShortcut"
                        />
                    </SettingsRow>
                    <SettingsRow
                        data-settings-search-target="conversation-font-size"
                        control-width="180"
                        label-as="label"
                        label-for="conversation-font-size"
                        :label="t('settings.general.conversationFontSize')"
                    >
                        <NumberInput
                            id="conversation-font-size"
                            unit="px"
                            :model-value="settings.conversationFontSize"
                            :min="CONVERSATION_FONT_SIZE.min"
                            :max="CONVERSATION_FONT_SIZE.max"
                            @update:model-value="saveConversationFontSize"
                        />
                    </SettingsRow>
                    <SettingsRow
                        data-settings-search-target="output-scroll"
                        control-width="180"
                        label-as="label"
                        label-class="block"
                        :label="t('settings.general.outputScrollBehavior')"
                        :label-attrs="{
                            'data-testid': 'settings-general-row-label',
                            for: 'output-scroll',
                        }"
                        control-class="ml-auto w-[180px]"
                        :control-attrs="{ 'data-testid': 'settings-general-control' }"
                    >
                        <CustomSelect
                            id="output-scroll"
                            v-model="settings.outputScrollBehavior"
                            :options="outputScrollBehaviorOptions"
                            @update:model-value="saveOutputScrollBehavior"
                        />
                    </SettingsRow>
                </div>
            </section>

            <section class="space-y-4">
                <h2 class="settings-section-title">
                    {{ t('settings.general.permissions') }}
                </h2>

                <div class="settings-row-group">
                    <SettingsRow
                        data-settings-search-target="default-permission-mode"
                        control-width="320"
                        label-as="label"
                        label-class="block"
                        :label="t('settings.general.defaultPermissionMode')"
                        :label-attrs="{ for: 'settings-default-permission-mode' }"
                        control-class="ml-auto w-full max-w-80"
                    >
                        <PermissionModePicker
                            id="settings-default-permission-mode"
                            v-model="settings.defaultPermissionMode"
                            data-testid="settings-default-permission-mode"
                            @update:model-value="saveDefaultPermissionMode"
                        />
                    </SettingsRow>
                    <SettingsRow
                        v-if="computerSettings"
                        data-settings-search-target="computer-use-foreground"
                        control-width="auto"
                        :label="t('settings.computerUse.field.foreground')"
                    >
                        <Switch
                            data-testid="computer-use-foreground-toggle"
                            size="lg"
                            :aria-label="t('settings.computerUse.field.foreground')"
                            :model-value="computerSettings.allowForeground"
                            :disabled="isSavingForegroundAccess"
                            @update:model-value="saveForegroundAccess"
                        />
                    </SettingsRow>
                </div>
            </section>

            <section class="space-y-4">
                <h2 class="settings-section-title">{{ t('settings.general.language') }}</h2>

                <div data-testid="settings-language-section" class="settings-row-group">
                    <SettingsRow
                        data-settings-search-target="language"
                        control-width="180"
                        label-as="label"
                        label-class="block"
                        :label="t('settings.general.interfaceLanguage')"
                        :label-attrs="{ 'data-testid': 'settings-general-row-label' }"
                        control-class="ml-auto w-[180px]"
                        :control-attrs="{ 'data-testid': 'settings-general-control' }"
                    >
                        <CustomSelect
                            v-model="pendingLanguage"
                            :options="languageOptions"
                            protect-option-text
                            @update:model-value="saveLanguage"
                        />
                    </SettingsRow>
                </div>
            </section>

            <MotionSettingsSection />

            <UpdateSettingsSection ref="updateSettingsSection" />
        </div>
    </div>
</template>
