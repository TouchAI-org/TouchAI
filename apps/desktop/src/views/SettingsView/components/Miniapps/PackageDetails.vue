<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3. -->
<script setup lang="ts">
    import { Button } from '@components/ui/button';
    import { ref } from 'vue';

    import { type MiniappInstalledApp } from '@/app/api/miniapps';
    import { MINIAPP_MODES } from '@/app/api/miniapps';
    import { type MiniappPackage } from '@/app/api/miniapps';
    import { t } from '@/i18n';

    import EntryInspector from './EntryInspector.vue';

    defineProps<{ item: MiniappPackage; installedApp?: MiniappInstalledApp }>();
    const activeEntry = ref('');
</script>
<template>
    <div class="space-y-5 text-sm">
        <section>
            <h2 class="mb-2 font-medium text-text-primary">
                {{ t('settings.miniapps.entries') }}
            </h2>
            <ul class="space-y-3">
                <li v-for="entry in item.manifest.contributes.entries" :key="entry.id">
                    <p class="break-words text-text-primary">{{ entry.title }}</p>
                    <ul class="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-text-secondary">
                        <template v-for="mode in MINIAPP_MODES" :key="mode">
                            <li v-if="entry.modes[mode]">
                                {{ t(`settings.miniapps.mode.${mode}`) }}
                            </li>
                        </template>
                    </ul>
                    <Button
                        variant="link"
                        data-testid="miniapp-entry-check"
                        @click="
                            activeEntry = JSON.stringify([item.packagePath, item.digest, entry.id])
                        "
                    >
                        {{ t('settings.miniapps.check.entry') }}
                    </Button>
                    <EntryInspector
                        v-if="
                            activeEntry ===
                            JSON.stringify([item.packagePath, item.digest, entry.id])
                        "
                        :key="activeEntry"
                        :item="item"
                        :entry-id="entry.id"
                        :installed-app="installedApp"
                        @close="activeEntry = ''"
                    />
                </li>
            </ul>
        </section>
        <section>
            <h2 class="mb-2 font-medium text-text-primary">
                {{ t('settings.miniapps.permissions') }}
            </h2>
            <ul v-if="item.manifest.permissions.length" class="space-y-1 text-text-secondary">
                <li v-for="permission in item.manifest.permissions" :key="permission">
                    {{ t(`settings.miniapps.permission.${permission}`) }}
                </li>
            </ul>
            <p v-else class="text-text-secondary">
                {{ t('settings.miniapps.noPermissions') }}
            </p>
        </section>
        <dl class="space-y-2 text-text-secondary">
            <div>
                <dt class="text-xs">{{ t('settings.miniapps.location') }}</dt>
                <dd class="break-all">{{ item.packagePath }}</dd>
            </div>
            <div>
                <dt class="text-xs">{{ t('settings.miniapps.digest') }}</dt>
                <dd class="font-mono text-xs break-all">{{ item.digest }}</dd>
            </div>
        </dl>
        <p class="text-xs text-text-tertiary">
            {{
                t('settings.miniapps.inventory', {
                    count: item.files.length,
                    bytes: item.totalBytes,
                })
            }}
        </p>
    </div>
</template>
