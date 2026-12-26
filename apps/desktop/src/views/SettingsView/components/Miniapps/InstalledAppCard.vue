<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3. -->

<script setup lang="ts">
    import CustomSelect from '@components/CustomSelect.vue';
    import { Button } from '@components/ui/button';
    import { Input } from '@components/ui/input';
    import { computed, ref } from 'vue';

    import { type MiniappInstalledApp } from '@/app/api/miniapps';
    import { type MiniappPackage } from '@/app/api/miniapps';
    import { t } from '@/i18n';

    import ConfigurationManager from './ConfigurationManager.vue';
    import CredentialManager from './CredentialManager.vue';
    import InstanceManager from './InstanceManager.vue';
    import PackageDetails from './PackageDetails.vue';

    const props = defineProps<{
        app: MiniappInstalledApp;
        candidates: readonly MiniappPackage[];
        busy: boolean;
    }>();
    const emit = defineEmits<{
        update: [item: MiniappPackage];
        rollback: [revision: string];
        enable: [enabled: boolean];
        rename: [name: string];
        copy: [];
        export: [];
        archive: [archived: boolean];
    }>();
    const reviewing = ref(false);
    const renaming = ref(false);
    const displayName = ref(props.app.record.displayName);
    const managingInstances = ref(false);
    const configuringCredentials = ref(false);
    const configuring = ref(false);
    const needsReview = computed(
        () =>
            !props.app.record.enabled ||
            props.app.package.manifest.permissions.some(
                (permission) => !props.app.record.grants.permissions.includes(permission)
            )
    );
    const updateSelection = ref('');
    const rollbackSelection = ref('');
    const updates = computed(() =>
        props.candidates.filter(
            (item) =>
                item.manifest.id === props.app.package.manifest.id &&
                item.manifest.data.schemaVersion ===
                    props.app.package.manifest.data.schemaVersion &&
                item.digest !== props.app.record.activeRevision &&
                !item.packagePath.startsWith(`${props.app.record.appId}/`)
        )
    );
    const updateOptions = computed(() =>
        updates.value.map((item) => ({
            value: JSON.stringify([item.packagePath, item.digest]),
            label: `${item.manifest.version} · ${item.digest.slice(7, 15)}`,
        }))
    );
    const rollbackOptions = computed(() =>
        props.app.revisions
            .filter((item) => item.digest !== props.app.record.activeRevision)
            .map((item) => ({
                value: item.digest,
                label: `${item.version} · ${item.digest.slice(7, 15)}`,
            }))
    );
    const selectedUpdate = computed(() =>
        updates.value.find(
            (item) => JSON.stringify([item.packagePath, item.digest]) === updateSelection.value
        )
    );
</script>

<template>
    <section
        class="space-y-4 rounded-card border border-border-subtle p-4"
        data-testid="miniapp-installed-card"
    >
        <div class="flex flex-wrap items-baseline justify-between gap-2">
            <h3 class="font-medium break-words text-text-primary">{{ app.record.displayName }}</h3>
            <span class="text-sm text-text-secondary">
                {{ app.package.manifest.version }} ·
                {{
                    t(
                        app.record.archived
                            ? 'miniapp.manage.archived'
                            : app.record.enabled
                              ? 'settings.miniapps.manage.enabled'
                              : 'settings.miniapps.manage.disabled'
                    )
                }}
            </span>
        </div>
        <form
            v-if="renaming"
            class="flex flex-wrap items-center gap-2"
            data-testid="miniapp-rename-form"
            @submit.prevent="emit('rename', displayName)"
            @keydown.esc.stop.prevent="renaming = false"
        >
            <Input
                v-model="displayName"
                variant="filled"
                :maxlength="320"
                :disabled="busy"
                :aria-label="t('miniapp.manage.name')"
            />
            <Button
                type="submit"
                variant="outline"
                :disabled="
                    busy ||
                    !displayName.trim() ||
                    displayName.trim() !== displayName ||
                    Array.from(displayName).length > 160
                "
            >
                {{ t('miniapp.manage.saveName') }}
            </Button>
            <Button type="button" variant="ghost" :disabled="busy" @click="renaming = false">
                {{ t('miniapp.launch.cancel') }}
            </Button>
        </form>
        <div class="flex flex-wrap gap-2">
            <Button
                variant="ghost"
                :disabled="busy"
                :data-testid="app.record.archived ? 'miniapp-unarchive' : 'miniapp-archive'"
                @click="emit('archive', !app.record.archived)"
            >
                {{ t(app.record.archived ? 'miniapp.manage.unarchive' : 'miniapp.manage.archive') }}
            </Button>
            <Button
                variant="ghost"
                :disabled="busy"
                data-testid="miniapp-rename"
                @click="renaming = !renaming"
            >
                {{ t('miniapp.manage.rename') }}
            </Button>
            <Button
                variant="ghost"
                :disabled="busy"
                data-testid="miniapp-copy"
                @click="emit('copy')"
            >
                {{ t('miniapp.manage.copy') }}
            </Button>
            <Button
                variant="ghost"
                :disabled="busy"
                data-testid="miniapp-export"
                @click="emit('export')"
            >
                {{ t('miniapp.manage.export') }}
            </Button>
        </div>
        <details class="space-y-4">
            <summary
                class="cursor-pointer rounded-control text-sm text-text-primary outline-offset-4 focus-visible:outline-2 focus-visible:outline-focus"
            >
                {{ t('settings.miniapps.manage.details') }}
            </summary>
            <PackageDetails :item="app.package" :installed-app="app" />
        </details>
        <Button variant="ghost" :disabled="busy" @click="managingInstances = !managingInstances">
            {{ t('miniapp.instances.title') }}
        </Button>
        <InstanceManager v-if="managingInstances" :app="app" />
        <template v-if="app.package.manifest.contributes.settings && !app.record.archived">
            <Button
                variant="ghost"
                :disabled="busy"
                data-testid="miniapp-configure"
                @click="configuring = !configuring"
            >
                {{ t('miniapp.configuration.title') }}
            </Button>
            <ConfigurationManager v-if="configuring" :key="app.record.activeRevision" :app="app" />
        </template>
        <template v-if="app.package.manifest.network && !app.record.archived">
            <Button
                variant="ghost"
                :disabled="busy"
                data-testid="miniapp-credentials"
                @click="configuringCredentials = !configuringCredentials"
            >
                {{ t('miniapp.credentials.title') }}
            </Button>
            <CredentialManager v-if="configuringCredentials" :app="app" />
        </template>
        <Button
            v-if="app.record.enabled"
            variant="outline"
            :disabled="busy"
            data-testid="miniapp-disable"
            @click="emit('enable', false)"
        >
            {{ t('settings.miniapps.manage.disable') }}
        </Button>
        <Button
            v-if="!app.record.archived && needsReview && !reviewing"
            variant="outline"
            :disabled="busy"
            data-testid="miniapp-enable"
            @click="reviewing = true"
        >
            {{
                t(
                    app.record.enabled
                        ? 'settings.miniapps.manage.review'
                        : 'settings.miniapps.manage.enable'
                )
            }}
        </Button>
        <section v-if="!app.record.archived && reviewing && needsReview" class="space-y-3">
            <p class="text-sm font-medium text-text-primary">
                {{ t('settings.miniapps.permissions') }}
            </p>
            <ul
                v-if="app.package.manifest.permissions.length"
                class="space-y-1 text-sm text-text-secondary"
            >
                <li v-for="permission in app.package.manifest.permissions" :key="permission">
                    {{ t(`settings.miniapps.permission.${permission}`) }}
                </li>
            </ul>
            <p v-else class="text-sm text-text-secondary">
                {{ t('settings.miniapps.noPermissions') }}
            </p>
            <ul
                v-if="app.package.manifest.network"
                class="space-y-1 font-mono text-xs break-all text-text-secondary"
                :aria-label="t('miniapp.network.origins')"
            >
                <li v-for="origin in app.package.manifest.network.origins" :key="origin">
                    {{ origin }}
                </li>
            </ul>
            <div class="flex gap-2">
                <Button
                    variant="outline"
                    :disabled="busy"
                    data-testid="miniapp-enable-confirm"
                    @click="emit('enable', true)"
                >
                    {{ t('settings.miniapps.manage.enableConfirm') }}
                </Button>
                <Button variant="ghost" :disabled="busy" @click="reviewing = false">
                    {{ t('settings.miniapps.check.close') }}
                </Button>
            </div>
        </section>
        <div v-if="updateOptions.length" class="space-y-2">
            <CustomSelect
                v-model="updateSelection"
                :options="updateOptions"
                :disabled="busy"
                :placeholder="t('settings.miniapps.manage.chooseUpdate')"
                :aria-label="t('settings.miniapps.manage.chooseUpdate')"
            />
            <Button
                variant="outline"
                :disabled="busy || !selectedUpdate"
                data-testid="miniapp-update"
                @click="selectedUpdate && emit('update', selectedUpdate)"
            >
                {{ t('settings.miniapps.manage.update') }}
            </Button>
        </div>
        <div v-if="rollbackOptions.length" class="space-y-2">
            <CustomSelect
                v-model="rollbackSelection"
                :options="rollbackOptions"
                :disabled="busy"
                :placeholder="t('settings.miniapps.manage.chooseRollback')"
                :aria-label="t('settings.miniapps.manage.chooseRollback')"
            />
            <Button
                variant="ghost"
                :disabled="
                    busy || !rollbackOptions.some((item) => item.value === rollbackSelection)
                "
                data-testid="miniapp-rollback"
                @click="emit('rollback', rollbackSelection)"
            >
                {{ t('settings.miniapps.manage.rollback') }}
            </Button>
        </div>
    </section>
</template>
