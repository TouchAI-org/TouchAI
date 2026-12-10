<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import PasswordInput from '@components/PasswordInput.vue';
    import { Input } from '@components/ui/input';
    import { computed, onUnmounted, ref, watch } from 'vue';

    import { useProductAnalyticsApi } from '@/app/api/analytics/product';
    import {
        mapProviderCategory,
        type ProviderConfigurationAttempt,
    } from '@/app/api/analytics/product';
    import type { Provider, ProviderPatch } from '@/app/api/models/administration';
    import {
        getProviderDriverDefinition,
        previewProviderEndpoints,
    } from '@/app/api/models/catalog';
    import { t } from '@/i18n';
    const { beginProviderConfigurationAttempt } = useProductAnalyticsApi();

    interface Props {
        provider: Provider;
    }

    interface Emits {
        (e: 'edit-start'): void;
        (
            e: 'update',
            data: ProviderPatch,
            providerId: number,
            attempt: ProviderConfigurationAttempt
        ): void;
    }

    const props = defineProps<Props>();
    const emit = defineEmits<Emits>();

    const form = ref({
        api_endpoint: props.provider.api_endpoint,
        api_key: props.provider.api_key || '',
    });

    const driverDefinition = computed(() => getProviderDriverDefinition(props.provider.driver));
    const trimmedApiEndpoint = computed(() => form.value.api_endpoint.trim());

    const apiTargets = computed(() =>
        previewProviderEndpoints(
            props.provider.driver,
            trimmedApiEndpoint.value,
            props.provider.config_json
        )
    );

    const generationApiPreview = computed(() => apiTargets.value?.generationTarget ?? '');

    const shouldShowGenerationApiPreview = computed(
        () => trimmedApiEndpoint.value.length > 0 && generationApiPreview.value.length > 0
    );

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let pendingEdit: { providerId: number; attempt: ProviderConfigurationAttempt } | null = null;

    function cancelPendingEdit() {
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = null;
        const edit = pendingEdit;
        pendingEdit = null;
        void edit?.attempt.abandon().catch(() => {});
    }

    onUnmounted(cancelPendingEdit);

    watch(
        () => props.provider,
        (newProvider, oldProvider) => {
            const providerChanged = newProvider.id !== oldProvider?.id;
            if (providerChanged) cancelPendingEdit();
            if (
                providerChanged ||
                (!pendingEdit &&
                    (newProvider.api_endpoint !== oldProvider?.api_endpoint ||
                        newProvider.api_key !== oldProvider?.api_key))
            ) {
                form.value = {
                    api_endpoint: newProvider.api_endpoint,
                    api_key: newProvider.api_key || '',
                };
            }
        },
        { flush: 'sync' }
    );

    const handleInput = () => {
        if (!pendingEdit) {
            pendingEdit = {
                providerId: props.provider.id,
                attempt: beginProviderConfigurationAttempt({
                    providerCategory: mapProviderCategory(props.provider.driver),
                    entry: 'settings',
                }),
            };
            emit('edit-start');
        }
        if (debounceTimer) {
            clearTimeout(debounceTimer);
        }

        const edit = pendingEdit;
        const patch = {
            api_endpoint: trimmedApiEndpoint.value,
            api_key: form.value.api_key || null,
        };
        debounceTimer = setTimeout(() => {
            debounceTimer = null;
            pendingEdit = null;
            if (!patch.api_endpoint) {
                void edit.attempt.abandon().catch(() => {});
                return;
            }

            emit('update', patch, edit.providerId, edit.attempt);
        }, 800);
    };
</script>

<template>
    <div class="space-y-4">
        <h2 class="text-reading font-medium text-text-heading">
            {{ t('settings.ai.providerConfigTitle') }}
        </h2>

        <div class="settings-row-group divide-y divide-border">
            <div class="px-5 py-4" data-settings-search-target="provider-endpoint">
                <label class="block text-sm font-normal text-text-primary">
                    {{ t('settings.ai.apiEndpointRequired') }}
                </label>
                <Input
                    v-model="form.api_endpoint"
                    variant="filled"
                    type="text"
                    class="mt-1.5 w-full"
                    :placeholder="driverDefinition.placeholder"
                    @input="handleInput"
                />
                <p
                    v-if="shouldShowGenerationApiPreview"
                    class="mt-2 text-xs break-all text-text-tertiary"
                >
                    {{ t('settings.ai.providerBaseUrlPreview') }}
                    <span class="font-mono text-text-tertiary">
                        {{ generationApiPreview }}
                    </span>
                </p>
            </div>

            <div class="px-5 py-4" data-settings-search-target="provider-api-key">
                <label class="block text-sm font-normal text-text-primary">API Key</label>
                <PasswordInput
                    v-model="form.api_key"
                    placeholder="sk-..."
                    class="mt-1.5"
                    @input="handleInput"
                />
            </div>
        </div>
    </div>
</template>
