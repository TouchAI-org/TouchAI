<script setup lang="ts">
    import CustomSelect from '@components/CustomSelect.vue';
    import SettingsRow from '@components/SettingsRow.vue';
    import { Switch } from '@components/ui/switch';
    import { computed, onMounted, ref } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import { useUpdatePreferencesApi, useUpdatesApi } from '@/app/api/updates';
    import type { AppUpdateChannel } from '@/app/api/updates/contracts';
    import {
        getAvailableAppUpdateVersion,
        getDownloadableAppUpdate,
        getInstallableAppUpdate,
    } from '@/app/api/updates/contracts';
    import { preferredAppUpdateDownload } from '@/app/api/updates/downloads';
    import {
        appUpdateReleaseNotes,
        appUpdateReleaseSections,
    } from '@/app/api/updates/releaseNotes';
    import { useAppUpdateState } from '@/composables/useAppUpdateState';
    import { APP_UPDATE_CHANNELS, appUpdateChannelLabel } from '@/config/appUpdate';
    import { APP_PRODUCT_CONFIG, APP_VERSION } from '@/config/product';
    import { getLocale, t } from '@/i18n';
    import { formatDateTime } from '@/i18n/format';

    import UpdateDetailsDialog from './UpdateDetailsDialog.vue';

    const updates = useUpdatesApi();
    const updatePreferences = useUpdatePreferencesApi();

    defineOptions({
        name: 'SettingsGeneralUpdateSection',
    });

    type ChannelOption = {
        value: AppUpdateChannel;
        label: string;
        description: string;
    };

    const updateState = useAppUpdateState();
    const appVersion = ref(APP_VERSION);
    const detailsOpen = ref(false);

    function channelDescriptionKey(channel: AppUpdateChannel) {
        return `settings.general.update.channel.${channel}.description` as const;
    }

    function channelLabelKey(channel: AppUpdateChannel) {
        return `settings.general.update.channel.${channel}.label` as const;
    }

    const channelOptions = computed<ChannelOption[]>(() =>
        APP_UPDATE_CHANNELS.map((value) => ({
            value,
            label: appUpdateChannelLabel(value),
            description: t(channelDescriptionKey(value)),
        }))
    );

    const visibleUpdate = computed(
        () => updateState.value.downloadedUpdate ?? updateState.value.availableUpdate
    );
    const latestUpdate = computed(() => updateState.value.latestUpdate);
    const targetVersion = computed(
        () =>
            visibleUpdate.value?.version ??
            latestUpdate.value?.version ??
            updateState.value.updateRequirement?.minimumSupportedVersion ??
            ''
    );
    const channelLabel = computed(() => t(channelLabelKey(updateState.value.channel)));
    const releaseNotes = computed(() => appUpdateReleaseNotes(updateState.value, getLocale()));
    const currentDisplayVersion = computed(
        () => updateState.value.currentVersion ?? appVersion.value
    );
    const releaseSections = computed(() =>
        appUpdateReleaseSections(updateState.value, getLocale(), currentDisplayVersion.value)
    );
    const hasCurrentReleaseNotes = computed(
        () =>
            latestUpdate.value?.version === currentDisplayVersion.value &&
            Boolean(releaseNotes.value)
    );
    const directDownload = computed(() =>
        preferredAppUpdateDownload(latestUpdate.value?.downloads ?? [])
    );
    const updateDownloadUrl = computed(
        () =>
            directDownload.value?.url ??
            latestUpdate.value?.releaseUrl ??
            APP_PRODUCT_CONFIG.repository.releasesUrl
    );

    const isChecking = computed(() => updateState.value.status === 'checking');
    const isDownloading = computed(() => updateState.value.status === 'downloading');
    const isInstalling = computed(() => updateState.value.status === 'installing');
    const isBusy = computed(() => isChecking.value || isDownloading.value || isInstalling.value);
    const canInstall = computed(() => Boolean(getInstallableAppUpdate(updateState.value)));
    const canUseInAppUpdate = computed(() => Boolean(getDownloadableAppUpdate(updateState.value)));
    const actionButtonClass =
        'inline-flex h-9 min-w-22 items-center justify-center rounded-control border border-transparent bg-surface-sunken px-3 text-dense font-normal text-text-primary transition-colors hover:bg-surface-active disabled:cursor-not-allowed disabled:opacity-50';
    const statusTitle = computed(() => {
        if (isChecking.value) {
            return t('settings.general.update.status.checking');
        }

        if (isDownloading.value) {
            return t('settings.general.update.status.downloading', {
                progress: updateState.value.downloadProgress ?? 0,
            });
        }

        if (isInstalling.value) {
            return t('settings.general.update.status.installing');
        }

        if (updateState.value.status === 'available' || updateState.value.status === 'downloaded') {
            return t('settings.general.update.status.availableVersion', {
                version: targetVersion.value || appVersion.value,
            });
        }

        if (updateState.value.status === 'not_available') {
            return t('settings.general.update.status.latestVersion', {
                version: currentDisplayVersion.value,
            });
        }

        if (updateState.value.status === 'failed') {
            return t('settings.general.update.status.failed');
        }

        if (updateState.value.status === 'unsupported') {
            return t('settings.general.update.status.unsupported');
        }

        return t('settings.general.update.status.currentVersion', {
            version: currentDisplayVersion.value,
        });
    });

    const statusDescription = computed(() => {
        if (updateState.value.lastCheckedAt) {
            return t('settings.general.update.lastChecked', {
                time: formatDateTime(updateState.value.lastCheckedAt),
            });
        }

        return '';
    });

    const primaryDetailsActionText = computed(() => {
        if (isDownloading.value) {
            return t('settings.general.update.dialog.action.downloading', {
                progress: updateState.value.downloadProgress ?? 0,
            });
        }

        if (isInstalling.value) {
            return t('settings.general.update.dialog.action.installing');
        }

        if (canInstall.value) {
            return t('settings.update.action.installRestart');
        }

        if (canUseInAppUpdate.value) {
            return t('settings.general.update.dialog.action.download');
        }

        return t('settings.general.update.dialog.action.openDownload');
    });

    const hasUpdateDetails = computed(() =>
        Boolean(getAvailableAppUpdateVersion(updateState.value, currentDisplayVersion.value))
    );

    const detailsTitle = computed(() =>
        hasUpdateDetails.value
            ? t('settings.general.update.dialog.newVersionTitle')
            : hasCurrentReleaseNotes.value
              ? t('settings.general.update.dialog.currentRelease')
              : t('settings.general.update.dialog.noVersion')
    );

    const dialogVersion = computed(() =>
        hasUpdateDetails.value
            ? targetVersion.value || currentDisplayVersion.value
            : currentDisplayVersion.value
    );
    const dialogPublishedAt = computed(() => {
        if (hasUpdateDetails.value) {
            return latestUpdate.value?.publishedAt ?? null;
        }

        return latestUpdate.value?.version === currentDisplayVersion.value
            ? latestUpdate.value.publishedAt
            : updateState.value.lastCheckedAt;
    });

    async function initializeUpdates() {
        try {
            appVersion.value = await updates.getVersion();
        } catch (error) {
            log.error('[SettingsGeneralUpdateSection] Failed to initialize updates:', error);
        }
    }

    async function checkForUpdates(source: 'manual' | 'settings-open' = 'manual') {
        return updates.checkNow(source);
    }

    async function checkAndOpenUpdates(source: 'manual' | 'settings-open' = 'manual') {
        if (isDownloading.value) {
            detailsOpen.value = true;
            return;
        }
        const completed = await checkForUpdates(source);
        const updateCanBeShown =
            completed ||
            canInstall.value ||
            canUseInAppUpdate.value ||
            ['available', 'downloaded', 'unsupported'].includes(updateState.value.status);
        if (updateCanBeShown && hasUpdateDetails.value) {
            detailsOpen.value = true;
        }
    }

    async function selectUpdateChannel(channel: AppUpdateChannel) {
        if (channel === updateState.value.channel || isBusy.value) {
            return;
        }

        await updatePreferences.setChannel(channel);
        await checkForUpdates('settings-open');
    }

    async function toggleAutoCheck() {
        if (isBusy.value) {
            return;
        }

        await updatePreferences.setAutoCheckEnabled(!updateState.value.autoCheckEnabled);
    }

    async function runDetailsAction() {
        if (isBusy.value) {
            return;
        }

        if (canInstall.value) {
            await updates.install();
            return;
        }

        if (canUseInAppUpdate.value) {
            await updates.download();
            return;
        }

        await updates.openDownload(updateDownloadUrl.value);
    }

    async function handlePrimaryAction() {
        await checkAndOpenUpdates();
    }

    defineExpose({ checkAndOpenUpdates });

    onMounted(() => {
        void initializeUpdates();
    });
</script>

<template>
    <section
        id="settings-update-section"
        class="space-y-4"
        data-settings-search-target="updates"
        data-settings-update-section="true"
        data-testid="settings-update-section"
    >
        <div>
            <h2 class="settings-section-title">
                {{ t('settings.general.update.channelTitle') }}
            </h2>
        </div>

        <div class="settings-row-group divide-y divide-neutral-200/70">
            <SettingsRow
                data-settings-search-target="update-channel"
                control-width="180"
                label-as="label"
                label-class="block"
                :label="t('settings.general.update.channelRowLabel')"
                :label-attrs="{ 'data-testid': 'settings-general-row-label' }"
                control-class="ml-auto w-[180px]"
                :control-attrs="{ 'data-testid': 'settings-general-control' }"
            >
                <CustomSelect
                    :model-value="updateState.channel"
                    :options="channelOptions"
                    :disabled="isBusy"
                    @update:model-value="selectUpdateChannel"
                />
            </SettingsRow>

            <SettingsRow
                data-settings-search-target="update-auto-check"
                control-width="auto"
                :label="t('settings.general.update.autoCheck')"
                :label-attrs="{ 'data-testid': 'settings-general-row-label' }"
            >
                <Switch
                    size="lg"
                    data-testid="settings-update-auto-check-toggle"
                    :model-value="updateState.autoCheckEnabled"
                    :disabled="isBusy"
                    @update:model-value="toggleAutoCheck"
                />
            </SettingsRow>

            <SettingsRow
                control-width="auto"
                :label="statusTitle"
                :label-attrs="{ 'data-testid': 'settings-update-status-title' }"
            >
                <template #description>
                    <div
                        v-if="statusDescription"
                        class="mt-0.5 text-[12px] leading-5 text-neutral-500"
                    >
                        {{ statusDescription }}
                    </div>
                    <div
                        v-if="updateState.status === 'failed' && updateState.error"
                        class="mt-0.5 text-[12px] leading-5 text-red-600"
                    >
                        {{ updateState.error }}
                    </div>
                </template>
                <div class="flex items-center justify-end gap-2">
                    <button
                        v-if="hasCurrentReleaseNotes"
                        type="button"
                        :class="actionButtonClass"
                        data-testid="settings-update-release-notes-action"
                        :disabled="isBusy"
                        @click="detailsOpen = true"
                    >
                        {{ t('settings.update.releaseNotes') }}
                    </button>
                    <button
                        type="button"
                        :class="actionButtonClass"
                        data-testid="settings-update-primary-action"
                        :disabled="isChecking || isInstalling"
                        @click="handlePrimaryAction"
                    >
                        {{
                            t(
                                isDownloading
                                    ? 'settings.general.update.action.showProgress'
                                    : 'settings.general.update.action.check'
                            )
                        }}
                    </button>
                </div>
            </SettingsRow>
        </div>

        <UpdateDetailsDialog
            v-if="detailsOpen"
            :title="detailsTitle"
            :version="dialogVersion"
            :channel="channelLabel"
            :published-at="dialogPublishedAt"
            :has-update="hasUpdateDetails"
            :release-notes="hasUpdateDetails || hasCurrentReleaseNotes ? releaseNotes : ''"
            :release-sections="hasUpdateDetails || hasCurrentReleaseNotes ? releaseSections : []"
            :package-size-bytes="
                hasUpdateDetails ? (visibleUpdate?.sizeBytes ?? directDownload?.sizeBytes) : null
            "
            :download-kind="hasUpdateDetails ? (visibleUpdate?.downloadKind ?? null) : null"
            :action-text="primaryDetailsActionText"
            :busy="isBusy"
            :download-progress="isDownloading ? (updateState.downloadProgress ?? 0) : null"
            :error="updateState.error"
            @close="detailsOpen = false"
            @action="runDetailsAction"
        />
    </section>
</template>
