<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { Button } from '@components/ui/button';
    import RefreshButton from '@components/ui/button/RefreshButton.vue';
    import { Input } from '@components/ui/input';
    import { Tooltip } from '@components/ui/tooltip';
    import { computed, ref } from 'vue';

    import type { Provider } from '@/app/api/models/administration';
    import { t } from '@/i18n';

    import { useSettingsResizablePanel } from '../../../composables/useSettingsResizablePanel';
    import ProviderCard from './ProviderCard.vue';

    interface Props {
        providers: Provider[];
        selectedProviderId: number | null;
        defaultModelProviderIds: Set<number>;
        updatingMetadata?: boolean;
        metadataUpdatedText?: string;
    }

    interface Emits {
        (e: 'select', providerId: number): void;
        (e: 'toggle-enabled', providerId: number): void;
        (e: 'add-custom'): void;
        (e: 'validation-error', message: string): void;
        (e: 'context-menu', providerId: number, event: MouseEvent): void;
        (e: 'refresh-metadata'): void;
    }

    const props = withDefaults(defineProps<Props>(), {
        updatingMetadata: false,
        metadataUpdatedText: '',
    });
    const emit = defineEmits<Emits>();
    const query = ref('');
    const filteredProviders = computed(() => {
        const search = query.value.trim().toLocaleLowerCase();
        return props.providers.filter((provider) =>
            provider.name.toLocaleLowerCase().includes(search)
        );
    });

    const {
        handleResizeKeyDown,
        handleResizePointerDown,
        panelMaxWidth,
        panelMinWidth,
        panelStyle,
        panelWidth,
    } = useSettingsResizablePanel();
</script>

<template>
    <div
        class="settings-side-panel"
        :style="panelStyle"
        data-settings-secondary-panel="true"
        data-testid="settings-ai-services-panel"
    >
        <div
            class="settings-provider-list-gutter flex shrink-0 items-center gap-2 overflow-hidden px-4 pt-5 pb-3"
        >
            <Input
                v-model="query"
                class="min-w-0 flex-1"
                variant="filled"
                :placeholder="t('settings.ai.searchProviders')"
                :aria-label="t('settings.ai.searchProviders')"
            />
            <Tooltip
                as-child
                :text="
                    [t('settings.ai.refreshModelInfo'), metadataUpdatedText]
                        .filter(Boolean)
                        .join('\n')
                "
            >
                <RefreshButton
                    data-settings-search-target="model-database"
                    :label="
                        t(
                            updatingMetadata
                                ? 'settings.ai.refreshing'
                                : 'settings.ai.refreshModelInfo'
                        )
                    "
                    :loading="updatingMetadata"
                    @click="emit('refresh-metadata')"
                />
            </Tooltip>
        </div>

        <div
            class="settings-provider-list-gutter settings-scrollbar min-h-0 flex-1 space-y-2 overflow-y-auto px-4 pb-4"
        >
            <p
                v-if="providers.length && !filteredProviders.length"
                class="px-2 py-8 text-center text-sm text-text-secondary"
            >
                {{ t('settings.ai.noMatchingProviders') }}
            </p>
            <ProviderCard
                v-for="provider in filteredProviders"
                :key="provider.id"
                :provider="provider"
                :is-selected="provider.id === selectedProviderId"
                :has-default-model="defaultModelProviderIds.has(provider.id)"
                @select="emit('select', provider.id)"
                @toggle-enabled="emit('toggle-enabled', provider.id)"
                @validation-error="emit('validation-error', $event)"
                @context-menu="emit('context-menu', provider.id, $event)"
            />
        </div>

        <div
            class="settings-provider-list-gutter settings-side-panel-footer shrink-0 overflow-hidden px-4"
        >
            <Button
                variant="strong"
                class="flex w-full items-center justify-center gap-2 break-words whitespace-normal"
                data-testid="settings-add-custom-provider-button"
                @click="emit('add-custom')"
            >
                <AppIcon name="plus" class="h-4 w-4" />
                {{ t('settings.ai.addProvider.title') }}
            </Button>
        </div>

        <Tooltip as-child :text="t('settings.ai.resizeProviderList')">
            <div
                data-testid="settings-ai-services-panel-resizer"
                role="separator"
                aria-orientation="vertical"
                :aria-valuemin="panelMinWidth"
                :aria-valuemax="panelMaxWidth"
                :aria-valuenow="panelWidth"
                tabindex="0"
                class="settings-side-panel-resizer"
                @keydown="handleResizeKeyDown"
                @pointerdown="handleResizePointerDown"
            />
        </Tooltip>
    </div>
</template>

<style scoped>
    /* Fixed controls reserve the same gutters as the list, even after filtering. */
    .settings-provider-list-gutter {
        scrollbar-gutter: stable both-edges;
    }
</style>
