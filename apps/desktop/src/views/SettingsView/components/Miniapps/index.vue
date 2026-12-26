<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->

<script setup lang="ts">
    import EmptyState from '@components/EmptyState.vue';
    import LoadingState from '@components/LoadingState.vue';
    import { Button } from '@components/ui/button';
    import { Input } from '@components/ui/input';
    import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import { useMiniappsApi } from '@/app/api/miniapps';
    import { type MiniappInstallations, type MiniappInstalledApp } from '@/app/api/miniapps';
    import { type MiniappPackage, type MiniappPackageInspection } from '@/app/api/miniapps';
    import { useAlert } from '@/composables/useAlert';
    import { t } from '@/i18n';

    import InstalledAppCard from './InstalledAppCard.vue';
    import PackageDetails from './PackageDetails.vue';

    defineOptions({ name: 'SettingsMiniappsSection' });
    const { miniappManagement, miniappPackages } = useMiniappsApi();

    const inspection = shallowRef<MiniappPackageInspection | null>(null);
    const installations = shallowRef<MiniappInstallations | null>(null);
    const saving = ref(false);
    const saved = ref(false);
    const importing = ref(false);
    const imported = ref(false);
    const exported = ref(false);
    const alert = useAlert();
    const loading = ref(false);
    const failed = ref(false);
    const query = ref('');
    const showArchived = ref(false);
    let disposed = false;

    const packages = computed(() => {
        const search = query.value.trim().toLowerCase();
        return (inspection.value?.packages ?? []).filter(
            ({ manifest, packagePath }) =>
                !installations.value?.apps.some((app) =>
                    packagePath.startsWith(`${app.record.appId}/`)
                ) &&
                (!search ||
                    [
                        manifest.name,
                        manifest.id,
                        ...manifest.contributes.entries.map((entry) => entry.title),
                        ...manifest.contributes.search.flatMap((entry) => entry.keywords),
                    ].some((text) => text.toLowerCase().includes(search)))
        );
    });
    const installedApps = computed(() =>
        (installations.value?.apps ?? []).filter(
            (app) =>
                (showArchived.value || !app.record.archived) &&
                (!query.value.trim() ||
                    [
                        app.record.displayName,
                        app.package.manifest.id,
                        ...app.package.manifest.contributes.entries.map((entry) => entry.title),
                        ...app.package.manifest.contributes.search.flatMap(
                            (entry) => entry.keywords
                        ),
                    ].some((text) => text.toLowerCase().includes(query.value.trim().toLowerCase())))
        )
    );
    const problems = computed(() => [
        ...(inspection.value?.diagnostics ?? []),
        ...(installations.value?.diagnostics ?? []),
    ]);
    const errorKeys = {
        STALE_RESULT: 'settings.miniapps.check.stale',
        GENERATION_CONFLICT: 'settings.miniapps.manage.conflict',
        HOST_INCOMPATIBLE: 'settings.miniapps.manage.incompatible',
        DATA_SCHEMA_MISMATCH: 'settings.miniapps.manage.schemaMismatch',
        APP_ID_MISMATCH: 'settings.miniapps.manage.identityMismatch',
        STORAGE_LIMIT: 'settings.miniapps.manage.storageLimit',
        MINIAPP_SCAN_BUSY: 'settings.miniapps.manage.busy',
        ACTIVATION_UNCERTAIN: 'settings.miniapps.manage.uncertain',
        INVALID_MANIFEST: 'settings.miniapps.diagnostic.INVALID_MANIFEST',
        INVALID_PACKAGE: 'settings.miniapps.diagnostic.INVALID_PACKAGE',
        FILE_EXISTS: 'miniapp.backup.exists',
        FILE_EXPORT_UNCERTAIN: 'miniapp.backup.exportUncertain',
        REVISION_DAMAGED: 'settings.miniapps.manage.damaged',
        INVALID_RECORD: 'settings.miniapps.manage.damaged',
        UNSUPPORTED_RECORD: 'settings.miniapps.manage.unsupported',
        INCOMPLETE_OPERATION: 'settings.miniapps.manage.incomplete',
        PACKAGE_UNREADABLE: 'settings.miniapps.diagnostic.PACKAGE_UNREADABLE',
        UNSAFE_PACKAGE: 'settings.miniapps.diagnostic.UNSAFE_PACKAGE',
        PACKAGE_LIMIT: 'settings.miniapps.diagnostic.PACKAGE_LIMIT',
        SCAN_LIMIT: 'settings.miniapps.diagnostic.SCAN_LIMIT',
        RUNTIME_UNSUPPORTED: 'settings.miniapps.runtime.unsupported',
        RUNTIME_UNAVAILABLE: 'settings.miniapps.runtime.failed',
        PERMISSION_DENIED: 'settings.miniapps.runtime.denied',
    } as const;
    function errorMessage(code: string) {
        return t(
            Object.prototype.hasOwnProperty.call(errorKeys, code)
                ? errorKeys[code as keyof typeof errorKeys]
                : 'settings.miniapps.manage.failed'
        );
    }
    function alreadyInstalled(digest: string) {
        return (
            installations.value?.apps.some((app) => app.record.activeRevision === digest) ?? false
        );
    }
    async function save(operation: () => Promise<MiniappInstalledApp>) {
        if (saving.value || loading.value || disposed) return;
        saving.value = true;
        saved.value = false;
        imported.value = false;
        exported.value = false;
        try {
            const app = await operation();
            if (disposed) return;
            const previous = installations.value ?? { apps: [], diagnostics: [], truncated: false };
            installations.value = {
                ...previous,
                apps: [
                    ...previous.apps.filter((item) => item.record.appId !== app.record.appId),
                    app,
                ],
            };
            saved.value = true;
        } catch (error) {
            if (!disposed) {
                const code = typeof error === 'string' ? error : 'FAILED';
                alert.error(errorMessage(code));
                log.warn('[SettingsMiniappsSection] Miniapp management action failed', code);
            }
        } finally {
            if (!disposed) saving.value = false;
        }
    }
    function install(item: MiniappPackage) {
        return save(() => miniappManagement.install(item));
    }
    function update(app: MiniappInstalledApp, item: MiniappPackage) {
        return save(() => miniappManagement.update(app, item));
    }
    function rollback(app: MiniappInstalledApp, revision: string) {
        return save(() => miniappManagement.rollback(app, revision));
    }
    function enable(app: MiniappInstalledApp, enabled: boolean) {
        return save(() => miniappManagement.setEnabled(app, enabled));
    }
    function rename(app: MiniappInstalledApp, name: string) {
        return save(() => miniappManagement.rename(app, name));
    }
    function archive(app: MiniappInstalledApp, archived: boolean) {
        return save(() => miniappManagement.setArchived(app, archived));
    }
    function copy(app: MiniappInstalledApp) {
        return save(() => miniappManagement.copy(app));
    }
    async function exportPackage(app: MiniappInstalledApp) {
        if (saving.value || loading.value || disposed) return;
        saving.value = true;
        exported.value = false;
        saved.value = false;
        imported.value = false;
        try {
            const result = await miniappManagement.export(app);
            if (!disposed) exported.value = result !== null;
        } catch (error) {
            if (!disposed) {
                const code = typeof error === 'string' ? error : 'FAILED';
                alert.error(errorMessage(code));
                log.warn('[SettingsMiniappsSection] Miniapp export failed', code);
            }
        } finally {
            if (!disposed) saving.value = false;
        }
    }
    async function importPackage() {
        if (saving.value || loading.value || disposed) return;
        saving.value = true;
        importing.value = true;
        imported.value = false;
        saved.value = false;
        try {
            const item = await miniappPackages.importPackage();
            if (!item || disposed) return;
            const previous = inspection.value ?? {
                packages: [],
                diagnostics: [],
                truncated: false,
            };
            const candidates = [
                item,
                ...previous.packages.filter(
                    (candidate) => candidate.packagePath !== item.packagePath
                ),
            ];
            inspection.value = {
                ...previous,
                packages: candidates.slice(0, 32),
                truncated: previous.truncated || candidates.length > 32,
            };
            query.value = '';
            imported.value = true;
        } catch (error) {
            if (!disposed) {
                const code = typeof error === 'string' ? error : 'FAILED';
                alert.error(errorMessage(code));
                log.warn('[SettingsMiniappsSection] Miniapp import failed', code);
            }
        } finally {
            if (!disposed) {
                saving.value = false;
                importing.value = false;
            }
        }
    }

    async function refresh() {
        if (loading.value || saving.value || disposed) return;
        loading.value = true;
        try {
            const next = await miniappPackages.inspect();
            if (disposed) return;
            // Native inspection and management share one bounded filesystem slot.
            const managed = await miniappManagement.list();
            if (disposed) return;
            inspection.value = next;
            installations.value = managed;
            failed.value = false;
            saved.value = false;
            imported.value = false;
        } catch {
            if (disposed) return;
            failed.value = true;
            log.warn('[SettingsMiniappsSection] MINIAPP_INSPECTION_FAILED');
        } finally {
            if (!disposed) loading.value = false;
        }
    }

    onMounted(() => void refresh());
    onBeforeUnmount(() => {
        disposed = true;
    });
</script>

<template>
    <div class="settings-page" data-testid="settings-miniapps-section">
        <header class="mb-6">
            <div class="flex flex-wrap items-center justify-between gap-4">
                <h1 class="settings-page-title">{{ t('settings.miniapps.title') }}</h1>
                <div class="flex flex-wrap gap-2">
                    <Button
                        variant="outline"
                        :disabled="loading || saving"
                        data-testid="miniapp-import"
                        @click="importPackage"
                    >
                        {{
                            t(
                                importing
                                    ? 'settings.miniapps.manage.importing'
                                    : 'settings.miniapps.manage.import'
                            )
                        }}
                    </Button>
                    <Button
                        variant="outline"
                        :disabled="loading || saving"
                        :failed="failed"
                        :error-hint="failed ? t('settings.miniapps.loadFailed') : undefined"
                        data-testid="miniapps-refresh"
                        data-settings-search-target="miniapps-refresh"
                        @click="refresh"
                    >
                        {{ t('settings.miniapps.refresh') }}
                    </Button>
                </div>
            </div>
        </header>

        <div
            class="space-y-5"
            data-settings-search-target="miniapps-list"
            :aria-busy="loading || saving"
        >
            <Input
                v-model="query"
                type="search"
                variant="filled"
                :maxlength="512"
                :aria-label="t('settings.miniapps.filter')"
                :placeholder="t('settings.miniapps.filter')"
            />

            <Button
                variant="ghost"
                data-testid="miniapp-show-archived"
                :aria-pressed="showArchived"
                @click="showArchived = !showArchived"
            >
                {{ t('miniapp.manage.showArchived') }}
            </Button>
            <p v-if="saved" role="status" class="text-sm text-text-primary">
                {{ t('settings.miniapps.manage.saved') }}
            </p>
            <p v-if="imported" role="status" class="text-sm text-text-primary">
                {{ t('settings.miniapps.manage.imported') }}
            </p>
            <p v-if="exported" role="status" class="text-sm text-text-primary">
                {{ t('miniapp.manage.exported') }}
            </p>
            <p
                v-if="inspection?.truncated || installations?.truncated"
                role="status"
                class="text-sm text-text-warning"
            >
                {{ t('settings.miniapps.truncated') }}
            </p>
            <LoadingState v-if="loading && !inspection" variant="brand" fill="min" />
            <EmptyState
                v-else-if="inspection && !packages.length && !installedApps.length"
                icon="blocks"
                :title="t(query.trim() ? 'settings.miniapps.noMatches' : 'settings.miniapps.empty')"
            />

            <section v-if="installedApps.length" class="space-y-3">
                <h2 class="text-sm font-medium text-text-secondary">
                    {{ t('settings.miniapps.manage.installed') }}
                </h2>
                <InstalledAppCard
                    v-for="app in installedApps"
                    :key="app.record.appId + ':' + app.record.generation"
                    :app="app"
                    :candidates="inspection?.packages ?? []"
                    :busy="loading || saving"
                    @update="update(app, $event)"
                    @rollback="rollback(app, $event)"
                    @enable="enable(app, $event)"
                    @rename="rename(app, $event)"
                    @copy="copy(app)"
                    @export="exportPackage(app)"
                    @archive="archive(app, $event)"
                />
            </section>

            <div v-if="packages.length" class="divide-y divide-border-subtle">
                <details
                    v-for="item in packages"
                    :key="item.packagePath + item.digest"
                    class="py-4"
                >
                    <summary
                        class="cursor-pointer rounded-control text-text-primary outline-offset-4 focus-visible:outline-2 focus-visible:outline-focus"
                    >
                        <span class="ml-2 font-medium break-words">{{ item.manifest.name }}</span>
                        <span class="ml-3 text-sm text-text-secondary">
                            {{ item.manifest.version }}
                        </span>
                        <span class="ml-3 text-xs text-text-tertiary">
                            {{
                                t(
                                    alreadyInstalled(item.digest)
                                        ? 'settings.miniapps.manage.installed'
                                        : 'settings.miniapps.notInstalled'
                                )
                            }}
                        </span>
                    </summary>
                    <div class="mt-4 space-y-5 pl-6 text-sm">
                        <Button
                            v-if="!alreadyInstalled(item.digest)"
                            variant="outline"
                            :disabled="loading || saving"
                            data-testid="miniapp-install"
                            @click="install(item)"
                        >
                            {{ t('settings.miniapps.manage.install') }}
                        </Button>
                        <PackageDetails :item="item" />
                    </div>
                </details>
            </div>
            <section v-if="problems.length">
                <h2 class="mb-3 text-sm font-medium text-text-primary">
                    {{ t('settings.miniapps.problems') }}
                </h2>
                <ul class="space-y-3 text-sm">
                    <li v-for="(problem, index) in problems" :key="index">
                        <p class="break-all text-text-secondary">{{ problem.packagePath }}</p>
                        <p class="text-text-danger">
                            {{ errorMessage(problem.code) }}
                        </p>
                    </li>
                </ul>
            </section>
        </div>
    </div>
</template>
