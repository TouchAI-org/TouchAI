<script setup lang="ts">
    import CustomSelect from '@components/CustomSelect.vue';
    import { Button } from '@components/ui/button';
    import { Input } from '@components/ui/input';
    import { computed, onScopeDispose, ref, watch } from 'vue';

    import type { Provider } from '@/app/api/models/administration';
    import { useModelDiscoveryApi } from '@/app/api/models/discovery';
    import {
        createPurposeBinding,
        type ModelPurpose,
        modelPurposes,
        purposeModels,
        readPurposeBinding,
        supportsPurpose,
        useModelPurposeSettings,
    } from '@/app/api/models/operations';
    import { type MessageKey, t } from '@/i18n';

    const props = defineProps<{ providers: Provider[] }>();
    const settings = useModelPurposeSettings();
    const discovery = useModelDiscoveryApi();
    const purpose = ref<ModelPurpose>('decision');
    const purposes = computed(() =>
        modelPurposes.map((value) => ({ value, label: t(`modelPurpose.${value}`) }))
    );
    const eligible = computed(() =>
        props.providers.filter((p) => p.enabled === 1 && supportsPurpose(p.driver, purpose.value))
    );
    const providerOptions = computed(() =>
        eligible.value.map((p) => ({ value: p.id, label: p.name }))
    );
    const providerId = ref<number | ''>('');
    const provider = computed(() => eligible.value.find((p) => p.id === providerId.value));
    const model = ref('');
    const saved = ref('');
    const reading = ref(false);
    const writing = ref(false);
    const busy = computed(() => reading.value || writing.value);
    const feedback = ref<MessageKey>();
    const choices = ref<{ value: string; label: string }[]>([]);
    const discovering = ref(false);
    let request: AbortController | undefined;
    let disposed = false;
    function resetDiscovery() {
        request?.abort();
        request = undefined;
        choices.value = [];
        discovering.value = false;
        feedback.value = undefined;
    }
    onScopeDispose(() => {
        disposed = true;
        request?.abort();
    });
    watch(
        purpose,
        async (next, _, onCleanup) => {
            let current = true;
            onCleanup(() => {
                current = false;
            });
            resetDiscovery();
            reading.value = true;
            saved.value = '';
            providerId.value = '';
            model.value = '';
            try {
                const value = await settings.read(next);
                if (!current) return;
                saved.value = value;
                const binding = readPurposeBinding(value);
                if (binding) {
                    providerId.value = binding.providerId;
                    model.value = binding.model;
                }
            } catch {
                if (current) feedback.value = 'settings.ai.loadFailed';
            } finally {
                if (current) reading.value = false;
            }
        },
        { immediate: true }
    );

    const endpoint = computed(() => provider.value?.api_endpoint);
    watch([providerId, endpoint, () => provider.value?.driver], resetDiscovery, { flush: 'sync' });
    const bindingFor = (p: Provider, id: string) =>
        createPurposeBinding(
            { providerId: p.id, driver: p.driver, apiEndpoint: p.api_endpoint },
            id
        );
    const validSavedDestination = ref(true);
    watch(
        [saved, eligible],
        async ([value, providers], _, onCleanup) => {
            let current = true;
            onCleanup(() => {
                current = false;
            });
            const selection = readPurposeBinding(value);
            const profile = providers.find((p) => p.id === selection?.providerId);
            const valid =
                !selection || (!!profile && (await bindingFor(profile, selection.model)) === value);
            if (current) validSavedDestination.value = valid;
        },
        { immediate: true }
    );

    function selectProvider(id: number) {
        providerId.value = id;
        model.value = '';
    }
    async function discover() {
        if (!provider.value || busy.value || discovering.value) return;
        resetDiscovery();
        const controller = new AbortController();
        request = controller;
        discovering.value = true;
        try {
            const models = await discovery.listModels(provider.value.id, {
                includeNonLanguage: true,
                signal: controller.signal,
            });
            if (controller.signal.aborted) return;
            choices.value = purposeModels(models, purpose.value).map((item) => ({
                value: item.id,
                label: item.name || item.id,
            }));
            if (!choices.value.length) feedback.value = 'modelPurpose.noModels';
        } catch {
            if (!controller.signal.aborted) feedback.value = 'modelPurpose.discoveryFailed';
        } finally {
            if (!controller.signal.aborted) discovering.value = false;
        }
    }
    async function commit(clear: boolean) {
        if (busy.value || (!clear && !provider.value)) return;
        resetDiscovery();
        writing.value = true;
        try {
            const value = clear ? '' : await bindingFor(provider.value!, model.value);
            if (disposed) return;
            await settings.write(purpose.value, value);
            if (disposed) return;
            saved.value = value;
            if (clear) {
                providerId.value = '';
                model.value = '';
            }
            feedback.value = 'common.saved';
        } catch {
            if (!disposed) feedback.value = 'settings.ai.saveFailed';
        } finally {
            if (!disposed) writing.value = false;
        }
    }
</script>

<template>
    <section data-settings-search-target="model-purposes" class="space-y-4">
        <h2 class="settings-section-title">{{ t('modelPurpose.title') }}</h2>
        <div class="grid min-w-0 gap-3">
            <CustomSelect
                v-model="purpose"
                :aria-label="t('modelPurpose.purpose')"
                :options="purposes"
                :disabled="busy"
            />
            <CustomSelect
                :model-value="provider ? providerId : ''"
                :aria-label="t('modelPurpose.provider')"
                placeholder-key="modelPurpose.provider"
                :options="providerOptions"
                :disabled="busy || !eligible.length"
                protect-option-text
                @update:model-value="selectProvider"
            />
            <p v-if="!eligible.length" class="text-sm text-text-secondary">
                {{ t('modelPurpose.noProvider') }}
            </p>
            <p
                v-if="saved && !validSavedDestination"
                role="status"
                class="text-sm text-text-secondary"
            >
                {{ t('modelPurpose.changed') }}
            </p>
            <div class="flex min-w-0 flex-wrap items-center gap-2">
                <Input
                    v-model="model"
                    class="min-w-0 flex-1"
                    variant="filled"
                    :aria-label="t('modelPurpose.modelId')"
                    :placeholder="t('modelPurpose.modelId')"
                    :disabled="busy || !provider"
                    maxlength="512"
                    autocomplete="off"
                    spellcheck="false"
                    @keydown.enter.prevent="model.trim() && commit(false)"
                />
                <Button
                    variant="outline-neutral"
                    data-testid="discover-purpose"
                    :disabled="busy || discovering || !provider"
                    @click="discover"
                >
                    {{ t(discovering ? 'common.loading' : 'modelPurpose.discover') }}
                </Button>
            </div>
            <CustomSelect
                v-if="choices.length"
                v-model="model"
                :options="choices"
                :aria-label="t('modelPurpose.models')"
                placeholder-key="modelPurpose.models"
                protect-option-text
                :disabled="busy"
            />
            <div class="flex flex-wrap items-center gap-2">
                <Button
                    variant="strong"
                    data-testid="save-purpose"
                    :disabled="busy || !provider || !model.trim()"
                    @click="commit(false)"
                >
                    {{ t('common.save') }}
                </Button>
                <Button
                    v-if="saved"
                    variant="outline-neutral"
                    data-testid="clear-purpose"
                    :disabled="busy"
                    @click="commit(true)"
                >
                    {{ t('common.clear') }}
                </Button>
                <span v-if="feedback" role="status" class="text-sm text-text-secondary">
                    {{ t(feedback) }}
                </span>
            </div>
        </div>
    </section>
</template>
