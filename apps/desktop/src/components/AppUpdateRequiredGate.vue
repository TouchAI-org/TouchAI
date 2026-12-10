<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { Button } from '@components/ui/button';
    import { EmptyState } from '@components/ui/empty-state';
    import { ProgressBar } from '@components/ui/progress-bar';
    import { computed, onMounted, onUnmounted, ref } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import { useUpdatesApi } from '@/app/api/updates';
    import type { AppUpdateState } from '@/app/api/updates/contracts';
    import { getDownloadableAppUpdate, getInstallableAppUpdate } from '@/app/api/updates/contracts';
    import { preferredAppUpdateDownload } from '@/app/api/updates/downloads';
    import { appUpdateReleaseNotes } from '@/app/api/updates/releaseNotes';
    import { getAppUpdateRequirementReasonText } from '@/app/api/updates/requirementText';
    import { APP_PRODUCT_CONFIG } from '@/config/product';
    import { getLocale, t } from '@/i18n';
    import { mapErrorToUserCategory } from '@/utils/errorCategory';

    const updates = useUpdatesApi();

    defineOptions({
        name: 'AppUpdateRequiredGate',
    });

    const updateState = ref<AppUpdateState>(updates.getState());
    let unsubscribe: (() => void) | null = null;

    const visibleUpdate = computed(
        () => updateState.value.downloadedUpdate ?? updateState.value.availableUpdate
    );
    const latestUpdate = computed(() => updateState.value.latestUpdate);
    const requirement = computed(() => updateState.value.updateRequirement);
    const shouldBlock = computed(() => requirement.value?.required ?? false);
    const isChecking = computed(() => updateState.value.status === 'checking');
    const isDownloading = computed(() => updateState.value.status === 'downloading');
    const isInstalling = computed(() => updateState.value.status === 'installing');
    const isBusy = computed(() => isChecking.value || isDownloading.value || isInstalling.value);
    const canUseInAppUpdate = computed(
        () =>
            Boolean(getDownloadableAppUpdate(updateState.value)) &&
            (requirement.value?.targetSatisfiesRequirement ?? false)
    );
    const canInstall = computed(() => Boolean(getInstallableAppUpdate(updateState.value)));
    const releaseNotes = computed(() => appUpdateReleaseNotes(updateState.value, getLocale()));
    const directDownload = computed(() =>
        preferredAppUpdateDownload(latestUpdate.value?.downloads ?? [])
    );
    const directDownloadUrl = computed(() => directDownload.value?.url ?? null);
    const releaseDownloadUrl = computed(
        () =>
            directDownloadUrl.value ??
            latestUpdate.value?.releaseUrl ??
            APP_PRODUCT_CONFIG.repository.releasesUrl
    );
    const targetVersionText = computed(() => {
        if (visibleUpdate.value?.version) {
            return t('settings.update.required.availableVersion', {
                version: visibleUpdate.value.version,
            });
        }

        if (latestUpdate.value?.version) {
            return t('settings.update.required.availableVersion', {
                version: latestUpdate.value.version,
            });
        }

        const minimumVersion = requirement.value?.minimumSupportedVersion;
        return minimumVersion
            ? t('appUpdate.requiredGate.minimumVersion', { version: minimumVersion })
            : t('appUpdate.requiredGate.supportedVersionRequired');
    });
    const continueAfterUpdateText = computed(() =>
        t('appUpdate.requiredGate.continueAfterUpdate', {
            target: targetVersionText.value,
            appName: APP_PRODUCT_CONFIG.displayName,
        })
    );
    const detailText = computed(() => {
        const parts = [
            getAppUpdateRequirementReasonText(requirement.value),
            requirement.value?.minimumSupportedVersion
                ? t('settings.update.required.minimumSupportedVersion', {
                      version: requirement.value.minimumSupportedVersion,
                  })
                : null,
            updateState.value.currentVersion
                ? t('appUpdate.requiredGate.currentVersion', {
                      version: updateState.value.currentVersion,
                  })
                : null,
        ].filter(Boolean);

        return parts.join(' ');
    });
    const primaryActionText = computed(() => {
        if (isChecking.value) {
            return t('settings.update.action.checking');
        }

        if (isDownloading.value) {
            return t('settings.update.action.downloading', {
                progress: updateState.value.downloadProgress ?? 0,
            });
        }

        if (isInstalling.value) {
            return t('settings.update.action.installing');
        }

        if (canInstall.value) {
            return t('settings.update.action.installRestart');
        }

        if (canUseInAppUpdate.value) {
            return t('settings.update.action.download');
        }

        return directDownloadUrl.value
            ? t('settings.update.action.downloadInstaller')
            : t('settings.update.action.downloadPage');
    });
    const errorDetailText = computed(() => {
        const error = updateState.value.error?.trim();
        return error ? t('settings.update.errorDetail', { error }) : '';
    });

    onMounted(async () => {
        unsubscribe = updates.subscribe((state) => {
            updateState.value = state;
        });

        try {
            await updates.initialize();
        } catch (error) {
            log.error('Failed to initialize update gate:', error);
        }
    });

    onUnmounted(() => {
        unsubscribe?.();
        unsubscribe = null;
    });

    async function runPrimaryAction() {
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

        await updates.openDownload(releaseDownloadUrl.value);
    }

    async function checkAgain() {
        if (isBusy.value) {
            return;
        }

        await updates.checkNow('manual');
    }
</script>

<template>
    <div
        v-if="shouldBlock"
        class="fixed inset-0 z-lightbox flex items-center justify-center bg-overlay px-4 py-6 backdrop-blur-sm"
        data-testid="app-update-required-gate"
        role="dialog"
        aria-modal="true"
        aria-labelledby="app-update-required-title"
    >
        <section
            class="t-modal hairline w-full max-w-xl rounded-panel bg-popover p-6 shadow-popover"
            data-state="open"
        >
            <div class="flex items-start gap-4">
                <div
                    class="flex h-11 w-11 shrink-0 items-center justify-center rounded-panel bg-status-danger-surface text-status-danger"
                >
                    <AppIcon name="exclamation-triangle" class="h-6 w-6" />
                </div>

                <div class="min-w-0 flex-1">
                    <h1
                        id="app-update-required-title"
                        class="font-serif text-xl font-semibold text-text-heading"
                    >
                        {{ t('settings.update.required.unsupported') }}
                    </h1>
                    <p class="mt-2 font-serif text-sm leading-6 text-text-secondary">
                        {{ continueAfterUpdateText }}
                    </p>
                </div>
            </div>

            <div class="mt-5 space-y-3">
                <EmptyState
                    v-if="detailText"
                    type="error"
                    size="inline"
                    :title="detailText"
                    class="hairline rounded-card bg-surface-sunken"
                />

                <ProgressBar
                    v-if="isDownloading"
                    :value="updateState.downloadProgress ?? 0"
                    :label="t('settings.update.downloadProgress')"
                />

                <div
                    v-if="releaseNotes"
                    class="hairline max-h-44 overflow-auto rounded-card bg-surface-sunken p-4"
                >
                    <div class="mb-2 text-sm font-medium text-text-heading">
                        {{ t('settings.update.releaseNotes') }}
                    </div>
                    <pre class="text-xs leading-5 whitespace-pre-wrap text-text-secondary">{{
                        releaseNotes
                    }}</pre>
                </div>
            </div>

            <div class="mt-6 flex flex-wrap justify-end gap-2">
                <Button
                    variant="outline"
                    :disabled="isBusy"
                    data-testid="app-update-required-check"
                    @click="checkAgain"
                >
                    <AppIcon name="refresh" class="size-4" />
                    {{ t('settings.update.action.recheck') }}
                </Button>
                <Button
                    variant="strong"
                    class="inline-flex h-9 items-center gap-2 px-4 text-sm"
                    :disabled="isBusy"
                    :failed="Boolean(errorDetailText)"
                    :error-hint="
                        updateState.error
                            ? mapErrorToUserCategory(updateState.error).message
                            : undefined
                    "
                    data-testid="app-update-required-primary"
                    @click="runPrimaryAction"
                >
                    <AppIcon
                        :name="
                            canInstall
                                ? 'check-circle'
                                : canUseInAppUpdate
                                  ? 'arrow-down'
                                  : directDownloadUrl
                                    ? 'arrow-down'
                                    : 'folder-open'
                        "
                        class="size-4"
                    />
                    {{ primaryActionText }}
                </Button>
            </div>
        </section>
    </div>
</template>
