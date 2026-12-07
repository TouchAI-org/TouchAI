<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->

<template>
    <div
        data-model-dropdown-popover="true"
        class="model-dropdown-popover search-surface-elevated flex max-h-96 w-80 flex-col overflow-hidden font-serif"
        :style="{
            maxHeight: 'min(24rem, var(--search-overlay-max-height, 24rem))',
            maxWidth: 'var(--search-overlay-max-width, 20rem)',
        }"
    >
        <div class="popover-search-header">
            <SearchField
                ref="searchInputRef"
                :model-value="localSearchQuery"
                :placeholder="t('popup.modelDropdown.searchPlaceholder')"
                @input="handleSearchInput"
            />
        </div>

        <div
            ref="dropdownListRef"
            class="popover-scrollport flex max-h-80 min-h-0 flex-col gap-1 overflow-y-auto"
            data-dropdown-list
        >
            <ListRow
                v-for="(model, index) in models"
                :key="model.id"
                :ref="
                    (el) => {
                        const element = (el as ComponentPublicInstance | null)?.$el ?? el;
                        if (element) itemRefs[index] = element as HTMLElement;
                    }
                "
                :state="modelRowState(index)"
                :aria-current="isCurrentModel(model) ? 'true' : undefined"
                class="t-dropdown-option model-dropdown-row"
                @pointermove="handlePointerMove($event, index)"
                @click="handleSelect(model.id)"
            >
                <span class="model-logo-cell shrink-0">
                    <ModelLogo :model-id="model.modelId" :name="model.name" size="sm" />
                </span>
                <div class="min-w-0 flex-1">
                    <div class="flex min-w-0 items-baseline gap-2">
                        <span
                            class="min-w-0 truncate text-xs font-medium text-card-foreground"
                            data-no-i18n="true"
                            translate="no"
                        >
                            {{ model.name }}
                        </span>
                        <span
                            class="min-w-0 shrink-0 truncate text-caption text-text-tertiary"
                            style="max-width: 45%"
                            data-no-i18n="true"
                            translate="no"
                        >
                            {{ model.providerName }}
                        </span>
                    </div>
                    <div class="mt-1 flex min-w-0 flex-wrap items-center gap-1">
                        <Badge
                            v-if="isDefaultModel(model)"
                            variant="tag"
                            size="sm"
                            tone="gray"
                            class="model-default-tag"
                        >
                            {{ t('common.default') }}
                        </Badge>
                        <ModelCapabilityTags :model="model" size="sm" />
                    </div>
                </div>
            </ListRow>

            <div v-if="models.length === 0" class="px-2">
                <EmptyState :title="emptyStateMessage" :icon="emptyStateIcon" size="compact">
                    <template #description>
                        <span v-if="effectiveSearchQuery">
                            {{ t('popup.modelDropdown.empty.tryShorter') }}
                        </span>
                        <span v-else class="inline-flex items-baseline">
                            <span>{{ emptySettingsPrompt.prefix }}</span>
                            <button
                                type="button"
                                class="cursor-pointer font-medium text-text-primary underline decoration-link-underline underline-offset-2 transition-colors hover:text-text-primary"
                                @click="openSettingsFromEmptyState"
                            >
                                {{ t('popup.modelDropdown.settingsCenter') }}
                            </button>
                            <span>{{ emptySettingsPrompt.suffix }}</span>
                        </span>
                    </template>
                </EmptyState>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
    import type { AppIconName } from '@components/appIconMap';
    import EmptyState from '@components/EmptyState.vue';
    import ModelCapabilityTags from '@components/ModelCapabilityTags.vue';
    import ModelLogo from '@components/ModelLogo.vue';
    import { Badge } from '@components/ui/badge';
    import { ListRow } from '@components/ui/list-row';
    import { SearchField } from '@components/ui/search-field';
    import type { ComponentPublicInstance } from 'vue';
    import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import { useSearchWindowApi } from '@/app/api/windows/presentation';
    import { t } from '@/i18n';
    import { matchShortcut } from '@/utils/shortcuts';

    import type { ModelDropdownData, ModelDropdownItem } from '../../types';

    defineOptions({
        name: 'SearchModelDropdownOverlay',
    });

    interface Props {
        data: ModelDropdownData | null;
        onModelSelect?: (modelDbId: number) => void | Promise<void>;
        onSearchQueryChange?: (query: string) => void | Promise<void>;
    }

    const searchWindow = useSearchWindowApi();
    const props = defineProps<Props>();

    const emit = defineEmits<{
        close: [];
    }>();

    const activeModelId = computed(() => props.data?.activeModelId ?? '');
    const activeProviderId = computed(() => props.data?.activeProviderId ?? null);
    const selectedModelId = computed(() => props.data?.selectedModelId ?? '');
    const selectedProviderId = computed(() => props.data?.selectedProviderId ?? null);

    /** The model this panel will send with: the row carries the selected fill. */
    function isCurrentModel(model: ModelDropdownItem): boolean {
        return (
            model.modelId === selectedModelId.value && model.providerId === selectedProviderId.value
        );
    }

    /** The product default, marked on the logo instead of with a second badge. */
    function isDefaultModel(model: ModelDropdownItem): boolean {
        return model.modelId === activeModelId.value && model.providerId === activeProviderId.value;
    }

    /** Pointer and keyboard share one highlight; the current model keeps its fill. */
    function modelRowState(index: number): 'default' | 'active' | 'selected' {
        const model = models.value[index];
        if (model && isCurrentModel(model)) {
            return 'selected';
        }

        return index === highlightedIndex.value ? 'active' : 'default';
    }
    const searchQuery = computed(() => props.data?.searchQuery ?? '');
    const models = computed<ModelDropdownItem[]>(() => props.data?.models ?? []);
    const effectiveSearchQuery = computed(() => {
        return localSearchQuery.value.trim() || searchQuery.value.trim();
    });

    const searchInputRef = ref<{
        focus: (options?: { preventScroll?: boolean }) => void;
        select: () => void;
    } | null>(null);
    const highlightedIndex = ref(0);
    const itemRefs = ref<HTMLElement[]>([]);
    const localSearchQuery = ref(props.data?.searchQuery ?? '');
    let scrollRafId: number | null = null;
    let disposed = false;
    let pointerPosition: { x: number; y: number } | null = null;

    function handlePointerMove(event: PointerEvent, index: number) {
        if (event.pointerType === 'touch') return;
        if (pointerPosition?.x === event.clientX && pointerPosition.y === event.clientY) return;
        pointerPosition = { x: event.clientX, y: event.clientY };
        highlightedIndex.value = index;
    }

    const emptyStateIcon = computed<AppIconName>(() => {
        return effectiveSearchQuery.value ? 'search' : 'database';
    });

    const emptyStateMessage = computed(() => {
        return effectiveSearchQuery.value
            ? t('popup.modelDropdown.empty.noMatches')
            : t('popup.modelDropdown.empty.noModels');
    });

    const emptySettingsPrompt = computed(() => {
        return {
            prefix: t('popup.modelDropdown.emptySetupPrefix'),
            suffix: t('popup.modelDropdown.emptySetupSuffix'),
        };
    });

    async function handleSelect(modelDbId: number) {
        if (!props.onModelSelect) {
            log.error('[SearchView] Model dropdown requires onModelSelect.');
            return;
        }

        try {
            await props.onModelSelect(modelDbId);
            emit('close');
        } catch (error) {
            log.error('[SearchView] Failed to select model from model dropdown:', error);
        }
    }

    async function openSettingsFromEmptyState() {
        try {
            await searchWindow.openSettingsWindow();
            emit('close');
        } catch (error) {
            log.error('[SearchView] Failed to open settings from model dropdown:', error);
        }
    }

    async function handleSearchInput(event: Event) {
        const target = event.target as HTMLInputElement;
        const query = target.value;
        localSearchQuery.value = query;
        highlightedIndex.value = 0;
        if (!props.onSearchQueryChange) return;
        try {
            await props.onSearchQueryChange(query);
        } catch (error) {
            log.error('[SearchView] Failed to update model dropdown search query:', error);
            localSearchQuery.value = searchQuery.value;
        }
    }

    const scrollToHighlighted = async () => {
        await nextTick();
        if (disposed) return;
        if (scrollRafId !== null) {
            cancelAnimationFrame(scrollRafId);
        }

        scrollRafId = requestAnimationFrame(() => {
            const highlightedElement = itemRefs.value[highlightedIndex.value];
            if (highlightedElement) {
                highlightedElement.scrollIntoView({
                    block: 'nearest',
                    behavior: 'auto',
                });
            }
            scrollRafId = null;
        });
    };

    function handleKeyDown(event: KeyboardEvent) {
        if (matchShortcut(props.data?.toggleShortcut, event)) {
            event.preventDefault();
            emit('close');
            return;
        }

        if (models.value.length === 0) {
            return;
        }

        if (event.key === 'ArrowDown') {
            event.preventDefault();
            highlightedIndex.value = Math.min(highlightedIndex.value + 1, models.value.length - 1);
            void scrollToHighlighted();
            return;
        }

        if (event.key === 'ArrowUp') {
            event.preventDefault();
            highlightedIndex.value = Math.max(highlightedIndex.value - 1, 0);
            void scrollToHighlighted();
            return;
        }

        if (event.key === 'Enter') {
            event.preventDefault();
            const model = models.value[highlightedIndex.value];
            if (model) {
                void handleSelect(model.id);
            }
        }
    }

    function handleOverlayShown() {
        searchInputRef.value?.focus({ preventScroll: true });
        if (!localSearchQuery.value) {
            searchInputRef.value?.select();
        }
        highlightedIndex.value = 0;
    }

    watch(
        () => searchQuery.value,
        (value) => {
            if (value === localSearchQuery.value) {
                return;
            }

            localSearchQuery.value = value;
        }
    );

    watch([searchQuery, models], ([query, nextModels], [previousQuery, previousModels]) => {
        if (query !== previousQuery) {
            highlightedIndex.value = 0;
            return;
        }
        const highlightedId = previousModels[highlightedIndex.value]?.id;
        const nextIndex = nextModels.findIndex((model) => model.id === highlightedId);
        highlightedIndex.value = nextIndex >= 0 ? nextIndex : 0;
    });

    onBeforeUnmount(() => {
        disposed = true;
        if (scrollRafId !== null) cancelAnimationFrame(scrollRafId);
    });

    defineExpose({
        handleOverlayShown,
        handleKeyDown,
    });
</script>

<style scoped>
    /*
     * The default model keeps no badge: the mark is a small circle at the logo
     * position. The logo is clipped by the circle, a scrim covers its lower
     * half, and the caption sits inside the circle in the product serif. The
     * column stays vertically centred in the row, so the circle never shifts
     * the two-line content beside it.
     */
    /* A fixed 32px leading cell keeps every logo on the same optical centre. */
    .model-logo-cell {
        display: inline-flex;
        width: 2rem;
        height: 2rem;
        align-items: center;
        justify-content: center;
        align-self: center;
    }
    /* Row edges do not override the capability tags' own colour treatment. */
    .model-dropdown-row:is([data-state='active'], [data-state='selected']) {
        box-shadow: var(--shadow-hairline);
    }

    .model-default-tag {
        background: var(--color-card);
        box-shadow: var(--shadow-hairline);
        color: var(--color-text-secondary);
        font-family: var(--font-serif);
    }
</style>
