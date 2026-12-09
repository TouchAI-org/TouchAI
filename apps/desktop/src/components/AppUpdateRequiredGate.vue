<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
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
        class="fixed inset-0 z-[9999] flex items-center justify-center bg-overlay px-4 py-6 backdrop-blur-sm"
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
                <div
                    v-if="detailText"
                    class="rounded-card border border-border-danger bg-status-danger-surface px-4 py-3 font-serif text-sm text-status-danger"
                >
                    {{ detailText }}
                </div>

                <div
                    v-if="isDownloading"
                    class="h-2 overflow-hidden rounded-full bg-surface-sunken"
                    :aria-label="t('settings.update.downloadProgress')"
                >
                    <div
                        class="t-progress h-full rounded-full bg-control"
                        :style="{ width: `${updateState.downloadProgress ?? 0}%` }"
                    />
                </div>

                <div
                    v-if="releaseNotes"
                    class="max-h-44 overflow-auto rounded-card border border-border bg-surface-sunken p-4"
                >
                    <div class="mb-2 font-serif text-sm font-medium text-text-heading">
                        {{ t('settings.update.releaseNotes') }}
                    </div>
                    <pre
                        class="font-serif text-xs leading-5 whitespace-pre-wrap text-text-secondary"
                        >{{ releaseNotes }}</pre
                    >
                </div>

                <div
                    v-if="errorDetailText"
                    class="rounded-card border border-border-danger bg-status-danger-surface px-4 py-3 font-serif text-sm text-status-danger"
                >
                    {{ errorDetailText }}
                </div>
            </div>

            <div class="mt-6 flex flex-wrap justify-end gap-2">
                <button
                    class="inline-flex items-center gap-2 rounded-control border border-border bg-surface-raised px-4 py-2 font-serif text-sm text-text-primary transition-colors hover:border-focus hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-50"
                    :disabled="isBusy"
                    data-testid="app-update-required-check"
                    @click="checkAgain"
                >
                    <AppIcon name="refresh" class="h-4 w-4" />
                    {{ t('settings.update.action.recheck') }}
                </button>
                <button
                    class="inline-flex items-center gap-2 rounded-control bg-control px-4 py-2 font-serif text-sm text-text-inverse transition-colors hover:bg-control-hover disabled:cursor-not-allowed disabled:opacity-50"
                    :disabled="isBusy"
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
                        class="h-4 w-4"
                    />
                    {{ primaryActionText }}
                </button>
            </div>
        </section>
    </div>
</template>
