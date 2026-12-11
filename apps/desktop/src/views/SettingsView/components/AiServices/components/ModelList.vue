<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import CustomSelect from '@components/CustomSelect.vue';
    import EmptyState from '@components/EmptyState.vue';
    import { Button } from '@components/ui/button';
    import RefreshButton from '@components/ui/button/RefreshButton.vue';
    import { SearchField } from '@components/ui/search-field';
    import { useAlert } from '@composables/useAlert';
    import { useMotion } from '@composables/useMotion';
    import { computed, onDeactivated, ref, watch } from 'vue';

    import type { Model, ModelPatch, NewModel, Provider } from '@/app/api/models/administration';
    import { getModelTypes, type ModelType, modelTypes } from '@/app/api/models/catalog';
    import { t, tp } from '@/i18n';

    import ModelFormDialog from './ModelFormDialog.vue';
    import ModelGroup from './ModelGroup.vue';
    interface Props {
        providerId: number;
        models: Model[];
        addedModelId?: number | null;
        defaultModelId: number | null;
        provider: Provider | undefined;
        refreshing?: boolean;
    }

    interface Emits {
        (e: 'create', data: NewModel): void;
        (e: 'update', id: number, data: ModelPatch): void;
        (e: 'delete', id: number, silent?: boolean): void;
        (e: 'set-default', id: number): void;
        (e: 'refresh'): void;
        (e: 'refreshing', value: boolean): void;
    }

    interface ModelGroupData {
        renderKey: string;
        groupKey: string;
        groupName: string;
        models: Model[];
    }

    function extractGroupKey(modelId: string): string {
        const beforeSlash = modelId.split('/')[0] || modelId;
        const withoutVersion = beforeSlash.replace(
            /[-\s]+(v?\d+[\d.]*|latest|preview|beta|alpha).*$/i,
            ''
        );

        if (!withoutVersion) {
            return beforeSlash;
        }

        return withoutVersion;
    }

    function extractBaseGroupKey(groupKey: string): string {
        const parts = groupKey.split('-');
        if (parts.length > 1) {
            return parts[0] || '';
        }
        return groupKey;
    }

    function groupModels(models: Model[], defaultModelId: number | null): ModelGroupData[] {
        const groupMap = new Map<string, Model[]>();
        const compareModels = (a: Model, b: Model) =>
            Number(b.id === defaultModelId) - Number(a.id === defaultModelId) ||
            a.model_id.localeCompare(b.model_id);

        for (const model of models) {
            const groupKey = extractGroupKey(model.model_id);

            if (!groupMap.has(groupKey)) {
                groupMap.set(groupKey, []);
            }

            groupMap.get(groupKey)!.push(model);
        }

        const groups: ModelGroupData[] = [];

        for (const [groupKey, groupModels] of groupMap.entries()) {
            const sortedModels = [...groupModels].sort(compareModels);

            groups.push({
                renderKey: `group:${groupKey}`,
                groupKey,
                groupName: groupKey,
                models: sortedModels,
            });
        }

        const mergedGroups: ModelGroupData[] = [];
        const singleModelGroups = groups.filter((g) => g.models.length === 1);
        const multiModelGroups = groups.filter((g) => g.models.length > 1);

        const baseGroupMap = new Map<string, ModelGroupData[]>();
        for (const group of singleModelGroups) {
            const baseKey = extractBaseGroupKey(group.groupKey);
            if (!baseGroupMap.has(baseKey)) {
                baseGroupMap.set(baseKey, []);
            }
            baseGroupMap.get(baseKey)!.push(group);
        }

        for (const [baseKey, groupsWithSameBase] of baseGroupMap.entries()) {
            if (groupsWithSameBase.length > 1) {
                const allModels = groupsWithSameBase.flatMap((g) => g.models);

                const sortedModels = allModels.sort(compareModels);

                mergedGroups.push({
                    renderKey: `family:${baseKey}`,
                    groupKey: baseKey,
                    groupName: baseKey,
                    models: sortedModels,
                });
            } else {
                const singleGroup = groupsWithSameBase[0];
                if (singleGroup) {
                    mergedGroups.push(singleGroup);
                }
            }
        }

        const finalGroups = [...multiModelGroups, ...mergedGroups];
        const defaultGroup = finalGroups.find((group) =>
            group.models.some((model) => model.id === defaultModelId)
        );

        finalGroups.sort(
            (a, b) =>
                Number(b === defaultGroup) - Number(a === defaultGroup) ||
                a.groupName.localeCompare(b.groupName)
        );

        return finalGroups;
    }

    const props = defineProps<Props>();
    const emit = defineEmits<Emits>();

    const alert = useAlert();
    const { reducedMotion } = useMotion();
    const listRootRef = ref<HTMLElement | null>(null);

    const showAddDialog = ref(false);
    const isAddDialogMounted = ref(false);
    const showEditDialog = ref(false);
    const editingModel = ref<Model | null>(null);
    const searchQuery = ref('');
    const typeFilter = ref<ModelType | 'all' | 'unknown'>('all');
    const typeOptions = computed(() => [
        { value: 'all' as const, label: t('model.type.all') },
        ...modelTypes.map((type) => ({ value: type, label: t(`model.type.${type}`) })),
        { value: 'unknown' as const, label: t('model.type.unknown') },
    ]);
    const defaultGuide = ref<{ modelId: number; sequence: number } | null>(null);
    watch(
        () => props.providerId,
        () => {
            defaultGuide.value = null;
            typeFilter.value = 'all';
        }
    );
    onDeactivated(() => {
        defaultGuide.value = null;
    });

    // 计算 placeholder 文本
    const searchPlaceholder = computed(() => {
        if (props.models.length > 0) {
            return tp('settings.ai.modelSearchPlaceholder', props.models.length);
        }
        return t('settings.ai.modelSearchGenericPlaceholder');
    });

    // 计算分组后的模型
    const modelGroups = computed(() => {
        let filteredModels = props.models;
        const selectedType = typeFilter.value;
        if (selectedType !== 'all') {
            filteredModels = filteredModels.filter((model) => {
                const types = getModelTypes(model);
                return selectedType === 'unknown'
                    ? types.length === 0
                    : types.includes(selectedType);
            });
        }

        // 如果有搜索关键词，过滤模型
        if (searchQuery.value.trim()) {
            const query = searchQuery.value.trim().toLowerCase();
            filteredModels = filteredModels.filter(
                (model) =>
                    model.name.toLowerCase().includes(query) ||
                    model.model_id.toLowerCase().includes(query)
            );
        }

        return groupModels(filteredModels, props.defaultModelId);
    });

    function scrollToDefaultModel(modelId: number) {
        if (
            props.defaultModelId !== modelId ||
            !modelGroups.value.some((group) => group.models.some((model) => model.id === modelId))
        ) {
            return;
        }

        listRootRef.value?.scrollIntoView({
            behavior: reducedMotion.value ? 'instant' : 'smooth',
            block: 'start',
            inline: 'nearest',
        });
    }

    function guideFirstModel(sequence: number) {
        searchQuery.value = '';
        typeFilter.value = 'all';
        const model = modelGroups.value[0]?.models[0];
        defaultGuide.value = model ? { modelId: model.id, sequence } : null;
    }

    defineExpose({ scrollToDefaultModel, guideFirstModel });

    function clearFilters() {
        searchQuery.value = '';
        typeFilter.value = 'all';
    }

    const startCreate = () => {
        isAddDialogMounted.value = true;
        showAddDialog.value = true;
    };

    const handleAddDialogClosed = () => {
        if (!showAddDialog.value) isAddDialogMounted.value = false;
    };

    const handleEditDialogClosed = () => {
        if (!showEditDialog.value) editingModel.value = null;
    };

    const handleCreate = (data: NewModel) => {
        emit('create', data);
        showAddDialog.value = false;
    };

    const handleEdit = (model: Model) => {
        editingModel.value = model;
        showEditDialog.value = true;
    };

    const handleUpdate = (data: ModelPatch) => {
        if (editingModel.value) {
            emit('update', editingModel.value.id, data);
            showEditDialog.value = false;
        }
    };

    const handleCancelEdit = () => {
        // Keep the snapshot mounted while DialogShell plays its exit animation.
        showEditDialog.value = false;
    };

    const handleRefresh = () => {
        // 检查是否已配置地址
        if (!props.provider) {
            alert.error(t('settings.ai.providerInfoMissing'));
            return;
        }

        if (!props.provider.api_endpoint) {
            alert.warning(t('settings.ai.configureApiUrlFirst'));
            return;
        }

        emit('refresh');
    };

    const handleDeleteGroup = async (groupKey: string) => {
        // 找到该分组下的所有模型
        const group = modelGroups.value.find((g) => g.groupKey === groupKey);
        if (!group) return;

        // 删除该分组下的所有模型，使用 silent 模式避免每次都提示
        for (let i = 0; i < group.models.length; i++) {
            const model = group.models[i];
            if (!model) continue;
            const isLast = i === group.models.length - 1;
            emit('delete', model.id, !isLast); // 只有最后一个不是 silent
        }
    };
</script>

<template>
    <div ref="listRootRef" class="scroll-mt-8 space-y-4 [overflow-anchor:none]">
        <div class="flex items-center justify-between gap-3">
            <h2 class="shrink-0 text-reading font-medium text-text-heading">
                {{ t('settings.ai.modelListTitle') }}
            </h2>

            <div class="flex flex-shrink-0 gap-1">
                <RefreshButton
                    data-testid="settings-model-refresh"
                    :label="
                        refreshing
                            ? t('settings.ai.refreshing')
                            : t('settings.ai.refreshModelsTitle')
                    "
                    :loading="refreshing"
                    @click="handleRefresh"
                />
                <Button
                    variant="ghost-neutral"
                    data-testid="settings-model-add"
                    :aria-label="t('settings.ai.addModelTitle')"
                    @click="startCreate"
                >
                    <AppIcon name="plus" class="h-4 w-4" />
                </Button>
            </div>
        </div>

        <div class="flex items-center gap-2">
            <SearchField
                v-model="searchQuery"
                variant="filled"
                :placeholder="searchPlaceholder"
                :aria-label="searchPlaceholder"
                class="h-9 min-w-0 flex-1"
            />
            <div class="w-36 shrink-0">
                <CustomSelect
                    v-model="typeFilter"
                    :options="typeOptions"
                    :aria-label="t('settings.ai.modelTypeFilter')"
                />
            </div>
        </div>

        <div v-if="models.length > 0 && modelGroups.length === 0">
            <EmptyState :title="t('settings.ai.noMatchingModels')" icon="search">
                <template v-if="searchQuery.trim()" #description>
                    {{ t('settings.ai.noMatchingModelsDescription', { query: searchQuery }) }}
                </template>
                <template #actions>
                    <Button variant="outline-neutral" @click="clearFilters">
                        {{ t(typeFilter === 'all' ? 'common.clearSearch' : 'common.clearFilters') }}
                    </Button>
                </template>
            </EmptyState>
        </div>

        <EmptyState
            v-else-if="models.length === 0"
            data-testid="settings-model-empty-state"
            :title="t('settings.ai.noModels')"
            :description="
                provider?.api_endpoint
                    ? t('settings.ai.emptyModelsFetchOrAdd')
                    : t('settings.ai.emptyModelsConfigureApi')
            "
            icon="llm"
        >
            <template #actions>
                <Button
                    variant="strong"
                    class="inline-flex items-center gap-1.5"
                    :disabled="refreshing || !provider?.api_endpoint"
                    @click="handleRefresh"
                >
                    <AppIcon
                        name="refresh"
                        class="h-4 w-4"
                        :class="{ 'animate-spin': refreshing }"
                    />
                    {{
                        refreshing ? t('settings.ai.fetchingModels') : t('settings.ai.fetchModels')
                    }}
                </Button>
                <Button variant="outline-neutral" @click="startCreate">
                    {{ t('settings.ai.addManually') }}
                </Button>
            </template>
        </EmptyState>

        <div v-else class="space-y-3">
            <ModelGroup
                v-for="group in modelGroups"
                :key="`${providerId}:${group.renderKey}`"
                :group="group"
                :added-model-id="addedModelId"
                :default-model-id="defaultModelId"
                :default-guide="defaultGuide"
                @update="(id, data) => emit('update', id, data)"
                @delete="(id) => emit('delete', id)"
                @delete-group="handleDeleteGroup"
                @set-default="(id: number) => emit('set-default', id)"
                @edit="handleEdit"
            />
        </div>

        <ModelFormDialog
            v-if="isAddDialogMounted"
            mode="create"
            :open="showAddDialog"
            :provider-id="providerId"
            @create="handleCreate"
            @cancel="showAddDialog = false"
            @closed="handleAddDialogClosed"
        />

        <ModelFormDialog
            v-if="editingModel"
            mode="edit"
            :open="showEditDialog"
            :model="editingModel"
            @update="handleUpdate"
            @cancel="handleCancelEdit"
            @closed="handleEditDialogClosed"
        />
    </div>
</template>
