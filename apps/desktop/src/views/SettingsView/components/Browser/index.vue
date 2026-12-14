<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import CustomSelect from '@components/CustomSelect.vue';
    import EmptyState from '@components/EmptyState.vue';
    import MotionList from '@components/MotionList.vue';
    import SettingsRow from '@components/SettingsRow.vue';
    import { Button } from '@components/ui/button';
    import { Input } from '@components/ui/input';
    import { Switch } from '@components/ui/switch';
    import { storeToRefs } from 'pinia';
    import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import type { InstalledBrowser } from '@/app/api/settings/browser';
    import {
        type BrowserFingerprintProfile,
        type BrowserSettingsConfig,
        DEFAULT_BROWSER_SETTINGS,
        getDefaultHomepageError,
        parseBrowserSettingsConfig,
        type ScreenshotAttachmentMode,
        serializeBrowserSettingsConfig,
    } from '@/app/api/settings/tools';
    import { t } from '@/i18n';
    import { useToolSettingsStore } from '@/stores/toolSettings';

    import { hasSettingsDraftChanges, mergeSettingsDraft } from '../../settingsDraftSync';
    import DomainRuleInput from './components/DomainRuleInput.vue';

    defineOptions({ name: 'SettingsBrowserSection' });

    const settingsStore = useToolSettingsStore();
    const { browserSettings } = storeToRefs(settingsStore);
    const draft = ref<BrowserSettingsConfig>(cloneConfig(browserSettings.value));
    let syncedConfig = cloneConfig(browserSettings.value);
    const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle');
    let autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
    let isSyncingFromStore = false;
    const blockedDomainDraft = ref('');
    const addingBlockedDomain = ref(false);
    const isEditingCustomBrowserExecutable = ref(false);
    const installedBrowsers = ref<InstalledBrowser[]>([]);
    const browserDiscoveryError = ref<string | null>(null);
    const defaultBrowserDataPath = ref('');
    const isDiscoveringInstalledBrowsers = ref(false);
    let isUnmounted = false;

    const DEFAULT_BROWSER_VALUE = 'default';
    const CUSTOM_BROWSER_VALUE = 'custom';

    const screenshotOptions = computed<Array<{ value: ScreenshotAttachmentMode; label: string }>>(
        () => [
            { value: 'ask', label: t('settings.browser.screenshot.ask') },
            { value: 'always', label: t('settings.browser.screenshot.always') },
            { value: 'never', label: t('settings.browser.screenshot.never') },
        ]
    );
    const fingerprintOptions = computed<Array<{ value: BrowserFingerprintProfile; label: string }>>(
        () => [
            { value: 'off', label: t('settings.browser.fingerprint.off') },
            { value: 'basic', label: t('settings.browser.fingerprint.basic') },
            { value: 'enhanced', label: t('settings.browser.fingerprint.enhanced') },
        ]
    );
    const defaultModeOptions = computed<Array<{ value: 'visible' | 'headless'; label: string }>>(
        () => [
            { value: 'visible', label: t('settings.browser.defaultMode.visible') },
            { value: 'headless', label: t('settings.browser.defaultMode.headless') },
        ]
    );

    const homepageError = computed(() => getDefaultHomepageError(draft.value));
    const homepageErrorText = computed(() => (homepageError.value ? t(homepageError.value) : null));
    const canSave = computed(() => !homepageError.value && saveState.value !== 'saving');
    const defaultHomepageValue = computed({
        get() {
            return draft.value.defaultHomepage.trim() || DEFAULT_BROWSER_SETTINGS.defaultHomepage;
        },
        set(value: string) {
            draft.value.defaultHomepage = value;
        },
    });
    const browserDataPathValue = computed({
        get() {
            return draft.value.browserDataPath.trim();
        },
        set(value: string) {
            draft.value.browserDataPath = value;
        },
    });
    const discoveredBrowserPaths = computed(
        () => new Set(installedBrowsers.value.map((browser) => browser.path))
    );
    const browserExecutableMode = computed({
        get() {
            if (isEditingCustomBrowserExecutable.value) {
                return CUSTOM_BROWSER_VALUE;
            }
            const configuredPath = draft.value.browserExecutablePath.trim();
            if (configuredPath) {
                return discoveredBrowserPaths.value.has(configuredPath)
                    ? configuredPath
                    : CUSTOM_BROWSER_VALUE;
            }
            return DEFAULT_BROWSER_VALUE;
        },
        set(value: string) {
            if (value === DEFAULT_BROWSER_VALUE) {
                isEditingCustomBrowserExecutable.value = false;
                draft.value.browserExecutablePath = '';
                return;
            }
            if (value === CUSTOM_BROWSER_VALUE) {
                isEditingCustomBrowserExecutable.value = true;
                if (discoveredBrowserPaths.value.has(draft.value.browserExecutablePath.trim())) {
                    draft.value.browserExecutablePath = '';
                }
                return;
            }
            isEditingCustomBrowserExecutable.value = false;
            draft.value.browserExecutablePath = value;
        },
    });
    const defaultBrowserDescription = computed(() => {
        const browser = installedBrowsers.value[0];
        if (!browser) return undefined;
        return t('settings.browser.executablePath.default.description', {
            browser: browser.name,
        });
    });
    const browserExecutableOptions = computed(() => [
        {
            value: DEFAULT_BROWSER_VALUE,
            label: t('settings.browser.executablePath.default'),
            description: defaultBrowserDescription.value,
        },
        ...installedBrowsers.value.map((browser) => ({
            value: browser.path,
            label: browser.name,
            description: browser.path,
        })),
        {
            value: CUSTOM_BROWSER_VALUE,
            label: t('settings.browser.executablePath.custom'),
        },
    ]);
    const isCustomBrowserExecutable = computed(
        () => browserExecutableMode.value === CUSTOM_BROWSER_VALUE
    );
    const selectedDefaultMode = computed({
        get() {
            return draft.value.headless ? 'headless' : 'visible';
        },
        set(value: 'visible' | 'headless') {
            draft.value.headless = value === 'headless';
        },
    });
    const fingerprintWindowWidth = computed({
        get() {
            return draft.value.fingerprintWindowSize.split(',')[0] ?? '';
        },
        set(value: string) {
            const [, height = ''] = draft.value.fingerprintWindowSize.split(',');
            draft.value.fingerprintWindowSize = `${value.trim()},${height.trim()}`;
        },
    });
    const fingerprintWindowHeight = computed({
        get() {
            return draft.value.fingerprintWindowSize.split(',')[1] ?? '';
        },
        set(value: string) {
            const [width = ''] = draft.value.fingerprintWindowSize.split(',');
            draft.value.fingerprintWindowSize = `${width.trim()},${value.trim()}`;
        },
    });

    watch(
        () => browserSettings.value,
        (config) => {
            const incoming = cloneConfig(config);
            isSyncingFromStore = true;
            draft.value = mergeSettingsDraft(syncedConfig, draft.value, incoming);
            syncedConfig = incoming;
            isEditingCustomBrowserExecutable.value = Boolean(
                draft.value.browserExecutablePath.trim() &&
                !discoveredBrowserPaths.value.has(draft.value.browserExecutablePath.trim())
            );
            queueMicrotask(() => {
                isSyncingFromStore = false;
            });
        },
        { deep: true }
    );

    function cloneConfig(config: BrowserSettingsConfig): BrowserSettingsConfig {
        return parseBrowserSettingsConfig(serializeBrowserSettingsConfig(config));
    }

    async function loadInstalledBrowsers(options: { force?: boolean } = {}) {
        const preserveCurrentBrowsers = installedBrowsers.value.length > 0;
        isDiscoveringInstalledBrowsers.value = true;
        try {
            browserDiscoveryError.value = null;
            const browsers = await settingsStore.loadInstalledBrowsers(options);
            if (isUnmounted) {
                return;
            }
            installedBrowsers.value = browsers;
            const configuredPath = draft.value.browserExecutablePath.trim();
            isEditingCustomBrowserExecutable.value = Boolean(
                configuredPath && !discoveredBrowserPaths.value.has(configuredPath)
            );
        } catch (error) {
            if (isUnmounted) {
                return;
            }
            browserDiscoveryError.value = error instanceof Error ? error.message : String(error);
            if (!preserveCurrentBrowsers) {
                installedBrowsers.value = [];
            }
        } finally {
            if (!isUnmounted) {
                isDiscoveringInstalledBrowsers.value = false;
            }
        }
    }

    async function loadDefaultBrowserDataPath() {
        try {
            const path = await settingsStore.loadDefaultBrowserDataPath();
            if (isUnmounted) {
                return;
            }
            defaultBrowserDataPath.value = path;
        } catch (error) {
            if (isUnmounted) {
                return;
            }
            log.error('[BrowserSettings] Failed to load default browser data path:', error);
            defaultBrowserDataPath.value = '';
        }
    }

    function handleBrowserExecutableDropdownOpen(open: boolean) {
        if (isUnmounted || !open || isDiscoveringInstalledBrowsers.value) {
            return;
        }

        void loadInstalledBrowsers({ force: true });
    }

    function normalizeDomain(value: string): string {
        return value.trim().toLowerCase();
    }

    function addDomain() {
        const domain = normalizeDomain(blockedDomainDraft.value);
        if (!domain) return;

        if (!draft.value.blockedDomains.some((rule) => rule.domain === domain)) {
            draft.value.blockedDomains = [...draft.value.blockedDomains, { domain }];
        }
        cancelAddingDomain();
    }

    function cancelAddingDomain() {
        blockedDomainDraft.value = '';
        addingBlockedDomain.value = false;
    }

    function removeDomain(domain: string) {
        draft.value.blockedDomains = draft.value.blockedDomains.filter(
            (rule) => rule.domain !== domain
        );
    }

    function scheduleAutoSave() {
        if (isUnmounted || isSyncingFromStore || !canSave.value) return;
        if (autoSaveTimer) {
            clearTimeout(autoSaveTimer);
        }
        autoSaveTimer = setTimeout(() => {
            autoSaveTimer = null;
            void saveSettings();
        }, 250);
    }

    watch(draft, scheduleAutoSave, { deep: true });

    onMounted(() => {
        void settingsStore
            .initialize()
            .catch((error) => log.error('[BrowserSettings] Failed to initialize settings:', error));
        void loadInstalledBrowsers();
        void loadDefaultBrowserDataPath();
    });

    onBeforeUnmount(() => {
        isUnmounted = true;
        if (autoSaveTimer) {
            clearTimeout(autoSaveTimer);
            autoSaveTimer = null;
        }
    });

    async function pickBrowserDataPath() {
        if (isUnmounted) return;
        try {
            const picked = await settingsStore.pickBrowserDataPath(
                draft.value.browserDataPath.trim() || defaultBrowserDataPath.value || undefined
            );
            if (!isUnmounted && typeof picked === 'string') {
                draft.value.browserDataPath = picked;
            }
        } catch (error) {
            log.error('[BrowserSettings] Failed to pick browser data path:', error);
        }
    }

    async function pickBrowserExecutable() {
        if (isUnmounted) return;
        try {
            const picked = await settingsStore.pickBrowserExecutable(
                draft.value.browserExecutablePath.trim() || undefined
            );
            if (!isUnmounted && typeof picked === 'string') {
                isEditingCustomBrowserExecutable.value = true;
                draft.value.browserExecutablePath = picked;
            }
        } catch (error) {
            log.error('[BrowserSettings] Failed to pick browser executable:', error);
        }
    }

    async function saveSettings() {
        if (isUnmounted || !canSave.value) return;
        saveState.value = 'saving';
        try {
            const submitted = cloneConfig(draft.value);
            const incoming = cloneConfig(browserSettings.value);
            await settingsStore.updateBrowserSettings(
                mergeSettingsDraft(syncedConfig, submitted, incoming)
            );
            await nextTick();
            if (isUnmounted) return;
            saveState.value = 'saved';
            syncedConfig = cloneConfig(browserSettings.value);
            if (hasSettingsDraftChanges(syncedConfig, cloneConfig(draft.value))) {
                scheduleAutoSave();
            }
        } catch (error) {
            log.error('[BrowserSettings] Failed to save browser settings:', error);
            if (!isUnmounted) saveState.value = 'error';
        }
    }
</script>

<template>
    <div class="settings-page" data-testid="settings-browser-section">
        <div class="settings-section-stack">
            <header class="settings-page-header flex items-start gap-4">
                <div class="max-w-2xl min-w-0">
                    <h1 class="settings-page-title" data-testid="browser-settings-title">
                        {{ t('settings.nav.browser.label') }}
                    </h1>
                    <p class="settings-section-description">
                        {{ t('settings.browser.description') }}
                    </p>
                </div>
                <Switch
                    size="lg"
                    class="ml-auto shrink-0"
                    data-testid="browser-enabled-toggle"
                    :model-value="draft.enabled"
                    @update:model-value="draft.enabled = !draft.enabled"
                />
            </header>

            <fieldset :disabled="!draft.enabled" class="contents">
                <section class="space-y-4">
                    <h2 class="settings-section-title">{{ t('settings.browser.section.data') }}</h2>
                    <div class="settings-row-group divide-y divide-border">
                        <SettingsRow
                            data-settings-search-target="browser-data-path"
                            control-width="320"
                            :label="t('settings.browser.browserDataPath')"
                            :description="t('settings.browser.browserDataPath.description')"
                            control-class="flex items-center gap-2"
                        >
                            <Input
                                v-model="browserDataPathValue"
                                variant="filled"
                                data-testid="browser-data-path-input"
                                class="min-w-0 flex-1 disabled:bg-surface-sunken"
                                :placeholder="
                                    defaultBrowserDataPath
                                        ? t('settings.browser.browserDataPath.default')
                                        : 'browser-data'
                                "
                                :disabled="!draft.enabled"
                            />
                            <Button
                                :aria-label="t('settings.browser.browserDataPath.pick')"
                                variant="ghost-neutral"
                                class="shrink-0"
                                :disabled="!draft.enabled"
                                @click="pickBrowserDataPath"
                            >
                                <AppIcon name="folder-open" class="h-4 w-4" />
                            </Button>
                        </SettingsRow>

                        <SettingsRow
                            data-settings-search-target="browser-executable"
                            control-width="320"
                            label-as="label"
                            :label="t('settings.browser.executablePath')"
                            control-class="space-y-2"
                        >
                            <template #description>
                                <div class="mt-1 text-xs text-text-tertiary">
                                    {{
                                        browserDiscoveryError ||
                                        t('settings.browser.executablePath.description')
                                    }}
                                </div>
                            </template>
                            <CustomSelect
                                v-model="browserExecutableMode"
                                data-testid="browser-executable-select"
                                :options="browserExecutableOptions"
                                :disabled="!draft.enabled"
                                @update:open="handleBrowserExecutableDropdownOpen"
                            />
                        </SettingsRow>

                        <SettingsRow
                            v-if="isCustomBrowserExecutable"
                            control-width="320"
                            label-as="label"
                            :label="t('settings.browser.executablePath.custom')"
                            :description="t('settings.browser.executablePath.custom.description')"
                            control-class="flex items-center gap-2"
                        >
                            <Input
                                v-model="draft.browserExecutablePath"
                                variant="filled"
                                data-testid="browser-executable-path-input"
                                class="min-w-0 flex-1 disabled:bg-surface-sunken"
                                placeholder="C:\Program Files\Google\Chrome\Application\chrome.exe"
                                :disabled="!draft.enabled"
                            />
                            <Button
                                :aria-label="t('settings.browser.executablePath.pick')"
                                variant="ghost-neutral"
                                class="shrink-0"
                                :disabled="!draft.enabled"
                                @click="pickBrowserExecutable"
                            >
                                <AppIcon name="folder" class="h-4 w-4" />
                            </Button>
                        </SettingsRow>

                        <SettingsRow
                            data-settings-search-target="browser-homepage"
                            control-width="320"
                            label-as="label"
                            :label="t('settings.browser.defaultHomepage')"
                        >
                            <template #description>
                                <div
                                    class="mt-1 text-xs"
                                    :class="
                                        homepageError ? 'text-status-danger' : 'text-text-tertiary'
                                    "
                                >
                                    {{
                                        homepageErrorText ||
                                        t('settings.browser.defaultHomepage.description')
                                    }}
                                </div>
                            </template>
                            <Input
                                v-model="defaultHomepageValue"
                                variant="filled"
                                data-testid="browser-default-homepage-input"
                                class="w-full disabled:bg-surface-sunken"
                                :class="
                                    homepageError
                                        ? 'border-border-danger bg-status-danger-surface text-status-danger'
                                        : ''
                                "
                                placeholder="https://touch-ai.org"
                                :disabled="!draft.enabled"
                            />
                        </SettingsRow>

                        <SettingsRow
                            data-settings-search-target="browser-mode"
                            control-width="320"
                            :label="t('settings.browser.defaultMode')"
                            :description="t('settings.browser.defaultMode.description')"
                        >
                            <CustomSelect
                                v-model="selectedDefaultMode"
                                data-testid="browser-default-mode-select"
                                :options="defaultModeOptions"
                                :disabled="!draft.enabled"
                            />
                        </SettingsRow>

                        <SettingsRow
                            data-settings-search-target="browser-screenshot"
                            control-width="320"
                            :label="t('settings.browser.screenshotAttachment')"
                            :description="t('settings.browser.screenshotAttachment.description')"
                        >
                            <CustomSelect
                                v-model="draft.screenshotAttachmentMode"
                                :options="screenshotOptions"
                                :disabled="!draft.enabled"
                            />
                        </SettingsRow>
                    </div>
                </section>

                <section class="mt-10 space-y-10">
                    <div data-settings-search-target="browser-blocked-domains">
                        <div class="mb-2 flex items-center justify-between">
                            <h2 class="settings-section-title">
                                {{ t('settings.browser.blockedDomains') }}
                            </h2>
                            <Button
                                variant="ghost"
                                size="icon-sm"
                                class="text-text-tertiary enabled:hover:text-text-primary"
                                :disabled="!draft.enabled"
                                @click="draft.enabled && (addingBlockedDomain = true)"
                            >
                                <AppIcon name="plus" class="h-5 w-5" />
                            </Button>
                        </div>
                        <MotionList
                            :items="addingBlockedDomain ? ['draft'] : []"
                            :item-key="(item) => item"
                            :gap="false"
                        >
                            <DomainRuleInput
                                v-model="blockedDomainDraft"
                                class="mb-2"
                                :disabled="!draft.enabled"
                                :label="t('settings.browser.blockedDomains')"
                                placeholder="example.com"
                                @submit="addDomain"
                                @cancel="cancelAddingDomain"
                            />
                        </MotionList>
                        <MotionList
                            v-slot="{ item: rule }"
                            :items="draft.blockedDomains"
                            :item-key="(rule) => rule.domain"
                            class="-mt-2"
                        >
                            <div class="flex gap-2">
                                <Input
                                    variant="filled"
                                    :model-value="rule.domain"
                                    :disabled="!draft.enabled"
                                    readonly
                                    type="text"
                                    spellcheck="false"
                                    class="flex-1 font-mono disabled:bg-surface-sunken"
                                />
                                <Button
                                    variant="ghost"
                                    size="icon-sm"
                                    class="self-center text-text-tertiary enabled:hover:text-status-danger"
                                    :disabled="!draft.enabled"
                                    @click="removeDomain(rule.domain)"
                                >
                                    <AppIcon name="x" class="h-5 w-5" />
                                </Button>
                            </div>
                        </MotionList>
                        <EmptyState
                            v-if="!draft.blockedDomains.length && !addingBlockedDomain"
                            :title="t('settings.browser.blockedDomains.emptyTitle')"
                            :description="t('settings.browser.blockedDomains.empty')"
                        >
                            <template v-if="draft.enabled" #actions>
                                <Button variant="outline" @click="addingBlockedDomain = true">
                                    {{ t('settings.browser.addDomainButton') }}
                                </Button>
                            </template>
                        </EmptyState>
                    </div>
                </section>

                <section class="mt-10 space-y-4">
                    <h2 class="settings-section-title">
                        {{ t('settings.browser.section.advanced') }}
                    </h2>
                    <div class="settings-row-group divide-y divide-border">
                        <SettingsRow
                            data-testid="browser-fingerprint-profile-row"
                            data-settings-search-target="browser-fingerprint"
                            control-width="320"
                            :label="t('settings.browser.fingerprintProfile')"
                            :description="t('settings.browser.fingerprintProfile.description')"
                        >
                            <CustomSelect
                                v-model="draft.fingerprintProfile"
                                :options="fingerprintOptions"
                                :disabled="!draft.enabled"
                            />
                        </SettingsRow>
                        <SettingsRow
                            data-settings-search-target="browser-locale-timezone"
                            control-width="320"
                            :label="t('settings.browser.localeTimezone')"
                            :description="t('settings.browser.localeTimezone.description')"
                            control-class="grid grid-cols-2 gap-2"
                        >
                            <Input
                                v-model="draft.fingerprintLocale"
                                variant="filled"
                                class="min-w-0 disabled:bg-surface-sunken"
                                placeholder="zh-CN"
                                :disabled="!draft.enabled"
                            />
                            <Input
                                v-model="draft.fingerprintTimezone"
                                variant="filled"
                                class="min-w-0 disabled:bg-surface-sunken"
                                placeholder="Asia/Shanghai"
                                :disabled="!draft.enabled"
                            />
                        </SettingsRow>
                        <SettingsRow
                            data-settings-search-target="browser-user-agent"
                            control-width="320"
                            :label="t('settings.browser.userAgent')"
                            :description="t('settings.browser.userAgent.description')"
                        >
                            <Input
                                v-model="draft.fingerprintUserAgent"
                                variant="filled"
                                class="w-full disabled:bg-surface-sunken"
                                placeholder="Mozilla/5.0 ..."
                                :disabled="!draft.enabled"
                            />
                        </SettingsRow>
                        <SettingsRow
                            data-settings-search-target="browser-window-size"
                            control-width="320"
                            :label="t('settings.browser.windowSize')"
                            :description="t('settings.browser.windowSize.description')"
                            control-class="grid grid-cols-2 gap-2"
                        >
                            <Input
                                v-model="fingerprintWindowWidth"
                                variant="filled"
                                data-testid="browser-window-width-input"
                                class="min-w-0 disabled:bg-surface-sunken"
                                placeholder="1366"
                                inputmode="numeric"
                                :disabled="!draft.enabled"
                            />
                            <Input
                                v-model="fingerprintWindowHeight"
                                variant="filled"
                                data-testid="browser-window-height-input"
                                class="min-w-0 disabled:bg-surface-sunken"
                                placeholder="768"
                                inputmode="numeric"
                                :disabled="!draft.enabled"
                            />
                        </SettingsRow>
                    </div>
                </section>
            </fieldset>
        </div>
    </div>
</template>
