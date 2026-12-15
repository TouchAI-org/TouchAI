<script setup lang="ts">
    import { computed, nextTick, onMounted, ref } from 'vue';

    import type { Index } from '@/app/api/attachments/presentation';
    import { MODEL_PICKER_MIN_HEIGHT } from '@/config/searchWindow';
    import ModelDropdownPopup from '@/views/SearchView/components/ModelDropdownPopup/index.vue';
    import QuickSearchPanel from '@/views/SearchView/components/QuickSearchPanel/index.vue';
    import SearchBar from '@/views/SearchView/components/SearchBar/index.vue';
    import SkillPickerPanel from '@/views/SearchView/components/SearchBar/SkillPickerPanel.vue';
    import type {
        FilePickerContext,
        SearchModelOverride,
    } from '@/views/SearchView/components/SearchBar/types';
    import SearchOverlayHost from '@/views/SearchView/components/SearchOverlayHost/index.vue';
    import { SEARCH_WINDOW_VISUAL_OUTSET } from '@/views/SearchView/searchWindowRegions';
    import type { ModelDropdownData, ModelDropdownItem } from '@/views/SearchView/types';

    import { previewModelItems } from './modelCatalog';

    const props = withDefaults(
        defineProps<{
            conversation?: boolean;
            initialQuery?: string;
            disabled?: boolean;
            initialAttachments?: Index[];
            models?: ModelDropdownItem[];
            compactWorkAreaHeight?: number;
        }>(),
        { initialQuery: '' }
    );

    const inputArea = ref<HTMLElement | null>(null);
    const searchBar = ref<InstanceType<typeof SearchBar> | null>(null);
    const quickSearch = ref<InstanceType<typeof QuickSearchPanel> | null>(null);
    const modelPicker = ref<InstanceType<typeof ModelDropdownPopup> | null>(null);
    const queryText = ref('');
    const attachments = ref<Index[]>([]);
    const modelOverride = ref<SearchModelOverride>({ modelId: null, providerId: null });
    const fileQuery = ref<string | null>(null);
    const filePickerContext = ref<FilePickerContext | null>(null);
    const skillInputActive = ref(false);
    const modelOpen = ref(false);
    const modelQuery = ref('');
    const anchor = ref<HTMLElement | null>(null);
    const row = ref<HTMLElement | null>(null);
    const frame = ref<HTMLElement | null>(null);
    const fileResultsOpen = computed(
        () =>
            !props.disabled &&
            !skillInputActive.value &&
            (fileQuery.value !== null || (!props.conversation && queryText.value.trim().length > 0))
    );
    const modelData = computed<ModelDropdownData>(() => ({
        permissionMode: 'ask',
        speedMode: 'standard',
        activeModelId: props.models?.[0]?.modelId ?? 'claude-sonnet-4-5',
        activeProviderId: 1,
        selectedModelId: modelOverride.value.modelId ?? '',
        selectedProviderId: modelOverride.value.providerId,
        searchQuery: modelQuery.value,
        models: props.models ?? previewModelItems,
        toggleShortcut: 'Ctrl+Shift+M',
    }));

    async function toggleModelPicker() {
        if (modelOpen.value) {
            modelOpen.value = false;
            return;
        }
        await searchBar.value?.prepareModelDropdownOpen();
        anchor.value = searchBar.value?.getModelDropdownAnchor() ?? null;
        row.value = anchor.value?.closest('[data-testid="search-bar"]') ?? null;
        frame.value = inputArea.value?.closest('.search-view-container') ?? null;
        modelQuery.value = '';
        modelOpen.value = true;
    }

    async function selectModel(id: number) {
        const override = await searchBar.value?.selectModelFromDropdown(id);
        if (override) modelOverride.value = override;
        modelOpen.value = false;
        await nextTick();
        searchBar.value?.focus();
    }

    function completeFile(index?: number): Index | null {
        const file = quickSearch.value?.getReferenceCandidate(index);
        if (!file) return null;
        const attachment: Index = {
            id: file.path,
            path: file.path,
            originPath: file.path,
            name: file.name,
            type: 'file',
        };
        if (!attachments.value.some((item) => item.id === attachment.id))
            attachments.value.push(attachment);
        return attachment;
    }

    onMounted(() => {
        void nextTick(async () => {
            searchBar.value?.insertTextAtCursor(props.initialQuery);
            await nextTick();
            attachments.value = props.initialAttachments ?? [];
        });
    });
    async function noop() {}
</script>

<template>
    <div
        ref="inputArea"
        class="relative flex w-full flex-col"
        :class="conversation ? 'shrink-0' : 'min-h-0 flex-1'"
    >
        <SearchBar
            ref="searchBar"
            v-model:query-text="queryText"
            :conversation="conversation"
            :disabled="disabled"
            :model-override="modelOverride"
            :attachments="attachments"
            :auto-select-first="conversation"
            :show-empty-results="conversation"
            :complete-file="completeFile"
            :file-picker-context="filePickerContext"
            :move-file-selection="(direction) => quickSearch?.moveSelection(direction) ?? false"
            :start-dragging="noop"
            @model-override-change="modelOverride = $event"
            @attachment-remove-request="
                attachments = attachments.filter((item) => item.id !== $event)
            "
            @attachment-restore-request="attachments.push($event)"
            @file-autocomplete-query-change="fileQuery = $event"
            @skill-input-active-change="skillInputActive = $event"
            @request-prefetch-model-dropdown="searchBar?.prefetchModelDropdownData()"
            @request-toggle-model-dropdown="toggleModelPicker"
        >
            <template #results="{ skillPicker, selectSkill }">
                <div
                    v-if="!conversation || fileQuery !== null || skillPicker"
                    v-show="fileResultsOpen || skillPicker"
                    :class="
                        conversation
                            ? 'composer-overlay'
                            : 'flex min-h-0 flex-1 flex-col justify-end'
                    "
                >
                    <QuickSearchPanel
                        v-if="!conversation || fileQuery !== null"
                        v-show="fileResultsOpen"
                        ref="quickSearch"
                        :open="fileResultsOpen"
                        :search-query="fileQuery ?? queryText"
                        :reference-mode="fileQuery !== null"
                        :compact="conversation"
                        :max-height="conversation ? 168 : undefined"
                        @reference="searchBar?.completeFileReference($event)"
                        @reference-state-change="filePickerContext = $event"
                    />
                    <SkillPickerPanel
                        v-if="skillPicker"
                        :picker="skillPicker"
                        :compact="conversation"
                        :max-height="conversation ? 168 : undefined"
                        @select="selectSkill"
                    />
                </div>
            </template>
        </SearchBar>
        <slot name="overlay" />
        <SearchOverlayHost
            :open="modelOpen"
            :anchor="anchor"
            :position-anchor="compactWorkAreaHeight ? frame : row"
            :compact-work-area-midpoint="
                compactWorkAreaHeight ? compactWorkAreaHeight / 2 : undefined
            "
            :max-viewport-height="
                compactWorkAreaHeight
                    ? compactWorkAreaHeight - SEARCH_WINDOW_VISUAL_OUTSET
                    : undefined
            "
            :minimum-content-height="MODEL_PICKER_MIN_HEIGHT"
            :layout-target="inputArea"
            :left-align-element="frame"
            :gap="fileResultsOpen && !conversation ? 0 : 5"
            preferred-side="bottom"
            @outside-click="modelOpen = false"
            @revealed="modelPicker?.handleOverlayShown()"
        >
            <ModelDropdownPopup
                ref="modelPicker"
                :data="modelData"
                :on-model-select="selectModel"
                :on-search-query-change="
                    (query) => {
                        modelQuery = query;
                    }
                "
                @close="modelOpen = false"
            />
        </SearchOverlayHost>
    </div>
</template>
