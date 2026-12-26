<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3. -->
<script setup lang="ts">
    import { Button } from '@components/ui/button';
    import { Input } from '@components/ui/input';
    import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';

    import { useMiniappsApi } from '@/app/api/miniapps';
    import { type MiniappCredentialSnapshot } from '@/app/api/miniapps';
    import { type MiniappInstalledApp } from '@/app/api/miniapps';
    import { t } from '@/i18n';
    const { miniappCredentials } = useMiniappsApi();

    const props = defineProps<{ app: MiniappInstalledApp }>();
    const snapshot = shallowRef<MiniappCredentialSnapshot>();
    const tokens = ref<Record<string, string>>({});
    const busy = ref(false);
    const failureAction = ref<'load' | 'save' | 'remove' | null>(null);
    const failureOrigin = ref('');
    let disposed = false;
    async function load() {
        if (busy.value || disposed) return;
        busy.value = true;
        failureAction.value = null;
        try {
            const value = await miniappCredentials.list(props.app);
            if (!disposed) snapshot.value = value;
        } catch {
            if (!disposed) {
                failureAction.value = 'load';
            }
        } finally {
            if (!disposed) busy.value = false;
        }
    }
    async function save(origin: string, remove = false) {
        if (!snapshot.value || busy.value || disposed) return;
        busy.value = true;
        failureAction.value = null;
        failureOrigin.value = origin;
        const token = remove ? null : (tokens.value[origin] ?? '');
        try {
            const value = await miniappCredentials.save(props.app, snapshot.value, origin, token);
            if (!disposed) {
                snapshot.value = value;
                if (!remove) tokens.value[origin] = '';
            }
        } catch {
            if (!disposed) failureAction.value = remove ? 'remove' : 'save';
        } finally {
            if (!disposed) busy.value = false;
        }
    }
    onMounted(load);
    onBeforeUnmount(() => {
        disposed = true;
        tokens.value = {};
    });
</script>
<template>
    <section class="space-y-3" :aria-busy="busy">
        <p class="text-sm text-text-secondary">{{ t('miniapp.credentials.scope') }}</p>
        <Button
            variant="ghost"
            :disabled="busy"
            :failed="failureAction === 'load'"
            :error-hint="failureAction === 'load' ? t('miniapp.credentials.failed') : undefined"
            @click="load"
        >
            {{ t('settings.miniapps.refresh') }}
        </Button>
        <form
            v-for="credential in snapshot?.credentials ?? []"
            :key="credential.origin"
            class="space-y-2"
            @submit.prevent="save(credential.origin)"
        >
            <p class="text-sm break-all text-text-primary">{{ credential.origin }}</p>
            <p class="text-sm text-text-secondary">
                {{
                    t(
                        credential.version
                            ? 'miniapp.credentials.configured'
                            : 'miniapp.credentials.empty'
                    )
                }}
            </p>
            <Input
                v-model="tokens[credential.origin]"
                type="password"
                variant="filled"
                :maxlength="2048"
                autocomplete="off"
                :disabled="busy"
                :aria-label="t('miniapp.credentials.token')"
            />
            <div class="flex gap-2">
                <Button
                    type="submit"
                    variant="outline"
                    :disabled="busy || !tokens[credential.origin]"
                    :failed="failureAction === 'save' && failureOrigin === credential.origin"
                    :error-hint="
                        failureAction === 'save' && failureOrigin === credential.origin
                            ? t('miniapp.credentials.failed')
                            : undefined
                    "
                >
                    {{ t('miniapp.credentials.save') }}
                </Button>
                <Button
                    type="button"
                    variant="ghost"
                    :disabled="busy || !credential.version"
                    :failed="failureAction === 'remove' && failureOrigin === credential.origin"
                    :error-hint="
                        failureAction === 'remove' && failureOrigin === credential.origin
                            ? t('miniapp.credentials.failed')
                            : undefined
                    "
                    data-testid="miniapp-remove-credential"
                    @click="save(credential.origin, true)"
                >
                    {{ t('miniapp.credentials.remove') }}
                </Button>
            </div>
        </form>
    </section>
</template>
