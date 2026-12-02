<!--
  - Copyright (c) 2025-2026. Qian Cheng. Licensed under GPL v3
  -->

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import LoadingState from '@components/LoadingState.vue';
    import MotionContent from '@components/MotionContent.vue';
    import { Button } from '@components/ui/button';
    import { useAlert } from '@composables/useAlert.ts';
    import { useContextMenu } from '@composables/useContextMenu.ts';
    import { useScrollFade } from '@composables/useScrollFade';
    import {
        computed,
        defineAsyncComponent,
        nextTick,
        onMounted,
        onUnmounted,
        ref,
        watch,
    } from 'vue';

    import type { ProviderConfigurationAttempt } from '@/app/api/analytics/product';
    import { useProductAnalyticsApi } from '@/app/api/analytics/product';
    import { mapProviderCategory } from '@/app/api/analytics/product';
    import { log } from '@/app/api/diagnostics';
    import type {
        Model,
        ModelPatch,
        ModelWithProvider,
        NewModel,
        NewProvider,
        Provider,
        ProviderPatch,
    } from '@/app/api/models/administration';
    import {
        ModelAdministrationError,
        useModelAdministrationApi,
    } from '@/app/api/models/administration';
    import {
        getProviderDriverDefinition,
        isProviderDriver as isLanguageDriver,
    } from '@/app/api/models/catalog';
    import { useModelDiscoveryApi } from '@/app/api/models/discovery';
    import { useModelMetadataApi } from '@/app/api/models/metadata';
    import { AppEvent, eventService } from '@/app/api/settings/events';
    import type { ModelSetupRequest } from '@/app/api/windows/contracts';
    import { locale, t } from '@/i18n';
    import { formatDateTime } from '@/i18n/format';

    defineOptions({
        name: 'SettingsAiServicesSection',
    });
    const props = defineProps<{ modelSetupRequest?: ModelSetupRequest | null }>();

    import BadgedLogo from './components/BadgedLogo.vue';
    import ModelList from './components/ModelList.vue';
    import ModelPurposeSettings from './components/ModelPurposeSettings.vue';
    import ProviderConfig from './components/ProviderConfig.vue';
    import ProviderList from './components/ProviderList.vue';
    const {
        beginProviderConfigurationAttempt,
        runProviderConfiguration,
        runProviderConfigurationAttempt,
    } = useProductAnalyticsApi();

    // Keep the editor's presentation dependencies out of the settings first paint.
    const ProviderFormDialog = defineAsyncComponent(
        () => import('./components/ProviderFormDialog.vue')
    );

    const alert = useAlert();
    const discovery = useModelDiscoveryApi();
    const metadata = useModelMetadataApi();
    const {
        createModel,
        createProvider,
        deleteModel,
        deleteProvider,
        findAllProvidersSorted,
        findDefaultModel,
        findModelsWithProvider,
        findProviderById,
        setDefaultModel,
        updateModel,
        updateProvider,
        persistRefreshedModels,
    } = useModelAdministrationApi();
    const lifetime = new AbortController();
    const metadataUpdatedAt = ref<string | null>(null);
    const updatingMetadata = ref(false);

    const contentScrollRef = ref<HTMLElement | null>(null);
    const modelListRef = ref<InstanceType<typeof ModelList> | null>(null);
    const providerListRef = ref<InstanceType<typeof ProviderList> | null>(null);
    const { scrollFadeStyle } = useScrollFade(contentScrollRef);

    const providerMenuItems = [
        { key: 'edit', label: t('common.edit'), icon: 'edit' as const },
        { key: 'delete', label: t('common.delete'), icon: 'trash' as const, danger: true },
    ];
    watch(locale, () => {
        providerMenuItems[0]!.label = t('common.edit');
        providerMenuItems[1]!.label = t('common.delete');
    });

    const { open: openProviderMenu } = useContextMenu<number>(
        providerMenuItems,
        (key, providerId) => {
            if (key === 'edit') {
                selectedProviderId.value = providerId;
                openEditProviderDialog(
                    providers.value.find((provider) => provider.id === providerId)
                );
            } else if (key === 'delete') {
                handleDeleteProvider(providerId);
            }
        }
    );

    const providers = ref<Provider[]>([]);
    const addedProviderId = ref<number | null>(null);
    const addedModelId = ref<number | null>(null);
    const modelsCache = ref<Map<number, ModelWithProvider[]>>(new Map()); // 缓存每个服务商的模型
    const selectedProviderId = ref<number | null>(null);
    const defaultModelId = ref<number | null>(null);
    const defaultModelProviderId = ref<number | null>(null);
    const loading = ref(true);
    const loadingModels = ref(false);
    const error = ref<string | null>(null);
    const showAddDialog = ref(false);
    const isAddDialogMounted = ref(false);
    const showEditDialog = ref(false);
    const isEditDialogMounted = ref(false);
    const editingProvider = ref<Provider | null>(null);
    const pendingEditConfiguration = ref<ProviderConfigurationAttempt | null>(null);
    const pendingAddConfiguration = ref<ProviderConfigurationAttempt | null>(null);
    const refreshing = ref(false);
    const refreshingProviderId = ref<number | null>(null);
    const instanceId = crypto.randomUUID();
    let unlistenAiModelsUpdated: (() => void) | null = null;
    let guidedRequestId: number | null = null;

    watch(
        [() => props.modelSetupRequest, loading],
        async ([request, busy], _previous, onCleanup) => {
            if (!request || busy || error.value || request.id === guidedRequestId) return;
            let cancelled = false;
            onCleanup(() => {
                cancelled = true;
            });
            providerListRef.value?.clearSearch();
            if (request.target !== 'default-model') return;
            try {
                const models = await findModelsWithProvider();
                if (cancelled || lifetime.signal.aborted) return;
                const configured = providers.value.filter((provider) =>
                    models.some((model) => model.provider_id === provider.id)
                );
                const provider =
                    configured.find((provider) => provider.enabled === 1) ?? configured[0];
                if (!provider) return;
                setCachedModels(
                    provider.id,
                    models.filter((model) => model.provider_id === provider.id)
                );
                await selectProvider(provider.id);
                await nextTick();
                if (
                    cancelled ||
                    lifetime.signal.aborted ||
                    selectedProviderId.value !== provider.id
                )
                    return;
                guidedRequestId = request.id;
                modelListRef.value?.guideFirstModel(request.id);
            } catch (error) {
                log.error('[AiServicesView] Failed to locate default model action:', error);
                alert.error(t('settings.ai.loadModelsFailed'));
            }
        },
        { flush: 'post' }
    );

    interface RefreshModelsNotificationOptions {
        success?: boolean;
        failure?: boolean;
        empty?: boolean;
    }

    const DEFAULT_REFRESH_MODELS_NOTIFICATIONS: Required<RefreshModelsNotificationOptions> = {
        success: true,
        failure: true,
        empty: true,
    };

    const AUTO_REFRESH_MODELS_NOTIFICATIONS: RefreshModelsNotificationOptions = {
        success: false,
        empty: false,
    };

    async function broadcastModelsUpdated() {
        if (lifetime.signal.aborted) return;
        await eventService.emit(AppEvent.AI_MODELS_UPDATED, {
            sourceId: instanceId,
            updatedAt: Date.now(),
        });
    }

    function setCachedModels(providerId: number, models: ModelWithProvider[]) {
        const nextCache = new Map(modelsCache.value);
        nextCache.set(providerId, models);
        modelsCache.value = nextCache;
    }

    function removeCachedModels(providerId: number) {
        const nextCache = new Map(modelsCache.value);
        nextCache.delete(providerId);
        modelsCache.value = nextCache;
    }

    function patchCachedModel(modelId: number, patch: Partial<Model>) {
        const nextCache = new Map(modelsCache.value);
        for (const [providerId, providerModels] of nextCache.entries()) {
            nextCache.set(
                providerId,
                providerModels.map((model) =>
                    model.id === modelId ? { ...model, ...patch } : model
                )
            );
        }
        modelsCache.value = nextCache;
    }

    function removeCachedModel(modelId: number) {
        const nextCache = new Map(modelsCache.value);
        for (const [providerId, providerModels] of nextCache.entries()) {
            nextCache.set(
                providerId,
                providerModels.filter((model) => model.id !== modelId)
            );
        }
        modelsCache.value = nextCache;
    }

    function findCachedModel(modelId: number): ModelWithProvider | undefined {
        for (const providerModels of modelsCache.value.values()) {
            const model = providerModels.find((item) => item.id === modelId);
            if (model) {
                return model;
            }
        }

        return undefined;
    }

    function patchProvider(providerId: number, patch: Partial<Provider>) {
        providers.value = providers.value.map((provider) =>
            provider.id === providerId ? { ...provider, ...patch } : provider
        );
    }

    function toModelWithProvider(model: Model, provider: Provider): ModelWithProvider {
        return {
            ...model,
            provider_name: provider.name,
            provider_driver: provider.driver,
            api_endpoint: provider.api_endpoint,
            api_key: provider.api_key,
            provider_config_json: provider.config_json,
            provider_enabled: provider.enabled,
            provider_logo: provider.logo,
        };
    }

    // 计算属性
    const selectedProvider = computed(
        () =>
            providers.value.find((provider) => provider.id === selectedProviderId.value) ??
            providers.value[0] ??
            null
    );

    const selectedProviderDriverLabel = computed(() =>
        selectedProvider.value
            ? getProviderDriverDefinition(selectedProvider.value.driver).label
            : ''
    );

    const selectedProviderModels = computed(() => {
        if (!selectedProviderId.value) return [];
        return modelsCache.value.get(selectedProviderId.value) || [];
    });

    const defaultModelProviderIds = computed(() => {
        const ids = new Set<number>();
        if (defaultModelProviderId.value !== null) {
            ids.add(defaultModelProviderId.value);
            return ids;
        }
        return ids;
    });

    async function ensureProviderSelected() {
        const nextProviders = providers.value;
        if (nextProviders.length === 0) {
            selectedProviderId.value = null;
            return;
        }

        const stillVisible = nextProviders.some(
            (provider) => provider.id === selectedProviderId.value
        );
        if (stillVisible) {
            return;
        }

        const nextProviderId = nextProviders[0]?.id ?? null;
        selectedProviderId.value = nextProviderId;
        if (nextProviderId !== null) {
            await loadModelsForProvider(nextProviderId);
        }
    }

    // 加载服务商列表
    const loadProviders = async () => {
        try {
            loading.value = true;
            error.value = null;

            const [nextProviders, defaultModel] = await Promise.all([
                findAllProvidersSorted(),
                findDefaultModel(),
            ]);
            if (lifetime.signal.aborted) return;
            providers.value = nextProviders;
            defaultModelId.value = defaultModel?.id || null;
            defaultModelProviderId.value = defaultModel?.provider_id || null;

            await ensureProviderSelected();
        } catch (err) {
            error.value = err instanceof Error ? err.message : t('settings.ai.loadFailed');
            log.error('Failed to load providers:', err);
        } finally {
            loading.value = false;
        }
    };

    // 加载指定服务商的模型（带缓存）
    const loadModelsForProvider = async (providerId: number, forceReload = false) => {
        // 如果缓存中已有数据且不强制刷新，直接返回
        if (!forceReload && modelsCache.value.has(providerId)) {
            return;
        }

        try {
            loadingModels.value = true;
            const models = await findModelsWithProvider({ providerId });
            if (lifetime.signal.aborted) return;
            setCachedModels(providerId, models);
        } catch (err) {
            log.error('Failed to load models:', err);
            alert.error(t('settings.ai.loadModelsFailed'));
        } finally {
            loadingModels.value = false;
        }
    };

    // 服务商操作
    const selectProvider = async (providerId: number) => {
        if (selectedProviderId.value === providerId) return;
        if (refreshing.value) {
            refreshing.value = false;
            refreshingProviderId.value = null;
        }

        selectedProviderId.value = providerId;

        // 加载该服务商的模型（使用缓存）
        await loadModelsForProvider(providerId);
    };

    const toggleProviderEnabled = async (providerId: number) => {
        try {
            const provider = providers.value.find((p) => p.id === providerId);
            if (!provider) return;

            const newEnabled = provider.enabled === 1 ? 0 : 1;
            await updateProvider({
                id: providerId,
                providerPatch: { enabled: newEnabled },
            });

            patchProvider(providerId, { enabled: newEnabled });
            await broadcastModelsUpdated();

            if (newEnabled === 1) {
                alert.success(t('settings.ai.providerEnabled'));
            } else {
                alert.info(t('settings.ai.providerDisabled'));
            }
        } catch (err) {
            alert.error(administrationMessage(err, t('settings.ai.operationFailed'), 'disable'));
        }
    };

    const handleValidationError = (message: string) => {
        alert.error(message);
    };

    function requireNonEmptyProviderField(value: string, label: string): string {
        const normalizedValue = value.trim();
        if (!normalizedValue) {
            throw new Error(t('settings.ai.fieldRequired', { label }));
        }
        return normalizedValue;
    }

    function normalizeProviderPatch(providerPatch: ProviderPatch): ProviderPatch {
        return {
            ...providerPatch,
            ...(providerPatch.name !== undefined
                ? {
                      name: requireNonEmptyProviderField(
                          providerPatch.name,
                          t('settings.ai.providerName')
                      ),
                  }
                : {}),
            ...(providerPatch.api_endpoint !== undefined
                ? {
                      api_endpoint: requireNonEmptyProviderField(
                          providerPatch.api_endpoint,
                          t('settings.ai.apiEndpoint')
                      ),
                  }
                : {}),
        };
    }

    function administrationMessage(
        error: unknown,
        fallback: string,
        action?: 'disable' | 'delete'
    ) {
        if (error instanceof ModelAdministrationError) {
            if (error.code === 'PROVIDER_HAS_DEFAULT_MODEL' && !action)
                return t('modelPurpose.changeDefault');
            if (error.code === 'PROVIDER_HAS_DEFAULT_MODEL')
                return t(
                    action === 'disable'
                        ? 'settings.ai.cannotDisableProviderWithDefaultModel'
                        : 'settings.ai.cannotDeleteProviderWithDefaultModel'
                );
            if (error.code === 'BUILTIN_PROVIDER')
                return t('settings.ai.cannotDeleteBuiltInProvider');
            if (error.code === 'PROVIDER_NOT_FOUND') return t('settings.ai.providerNotFound');
            return fallback;
        }
        return error instanceof Error ? error.message : fallback;
    }

    const handleProviderContextMenu = (providerId: number, event: MouseEvent) => {
        openProviderMenu(event, providerId);
    };

    const handleUpdateProvider = async (
        data: ProviderPatch,
        providerId: number,
        attempt: ProviderConfigurationAttempt
    ) => {
        try {
            const normalizedProviderPatch = await runProviderConfigurationAttempt(
                attempt,
                async () => {
                    const normalizedProviderPatch = normalizeProviderPatch(data);
                    await updateProvider({
                        id: providerId,
                        providerPatch: normalizedProviderPatch,
                    });
                    return normalizedProviderPatch;
                }
            );
            patchProvider(providerId, normalizedProviderPatch);
            if (selectedProviderId.value === providerId) {
                await refreshSelectedProviderModelsAfterConfigChange();
            }
        } catch (err) {
            alert.error(administrationMessage(err, t('settings.ai.saveFailed')));
        }
    };

    const handleAddCustomProvider = () => {
        const previous = pendingAddConfiguration.value;
        if (previous) {
            pendingAddConfiguration.value = null;
            void previous.abandon().catch(() => {});
        }
        // Begin at the real add-dialog start so an abandoned create stays an
        // unfinished configuration rather than a fabricated save.
        pendingAddConfiguration.value = beginProviderConfigurationAttempt({
            providerCategory: 'other',
            entry: 'settings',
        });
        isAddDialogMounted.value = true;
        showAddDialog.value = true;
    };

    const handleAddDialogClosed = () => {
        if (showAddDialog.value) return;
        isAddDialogMounted.value = false;
        const attempt = pendingAddConfiguration.value;
        pendingAddConfiguration.value = null;
        void attempt?.abandon().catch(() => {});
    };

    const openEditProviderDialog = (provider = selectedProvider.value) => {
        if (!provider) return;
        // A previous edit that never closed cleanly must release its handle
        // before a new attempt replaces it.
        const previousAttempt = pendingEditConfiguration.value;
        if (previousAttempt) {
            pendingEditConfiguration.value = null;
            void previousAttempt.abandon().catch(() => {});
        }
        // Capture the attempt at the real edit start, so an edit that is
        // abandoned without saving stays an unfinished configuration event
        // rather than a fabricated save.
        pendingEditConfiguration.value = beginProviderConfigurationAttempt({
            providerCategory: mapProviderCategory(provider.driver),
            entry: 'settings',
        });
        editingProvider.value = provider;
        isEditDialogMounted.value = true;
        showEditDialog.value = true;
    };

    const handleEditProvider = () => openEditProviderDialog();

    const handleEditDialogClosed = () => {
        if (showEditDialog.value) return;
        isEditDialogMounted.value = false;
        editingProvider.value = null;
        // The edit session ended without a save: keep the started event honest
        // and release only the native operation handle.
        const attempt = pendingEditConfiguration.value;
        pendingEditConfiguration.value = null;
        void attempt?.abandon().catch(() => {});
    };

    const handleCreateProvider = async (data: NewProvider) => {
        const attempt = pendingAddConfiguration.value;
        pendingAddConfiguration.value = null;
        try {
            const create = () =>
                createProvider({
                    ...data,
                    name: requireNonEmptyProviderField(data.name, t('settings.ai.providerName')),
                    api_endpoint: requireNonEmptyProviderField(
                        data.api_endpoint,
                        t('settings.ai.apiEndpoint')
                    ),
                });
            const createdProvider = await (attempt
                ? runProviderConfigurationAttempt(attempt, create)
                : runProviderConfiguration(
                      {
                          providerCategory: mapProviderCategory(data.driver),
                          entry: 'settings',
                      },
                      create
                  ));
            addedProviderId.value = createdProvider.id;
            providers.value = [...providers.value, createdProvider];
            await nextTick();
            addedProviderId.value = null;
            selectedProviderId.value = createdProvider.id;
            showAddDialog.value = false;
            await refreshSelectedProviderModelsAfterConfigChange();
        } catch (err) {
            alert.error(administrationMessage(err, t('settings.ai.createFailed')));
        }
    };

    const handleUpdateProviderInfo = async (data: ProviderPatch) => {
        const providerId = editingProvider.value?.id;
        if (providerId === undefined) return;

        const attempt = pendingEditConfiguration.value;
        pendingEditConfiguration.value = null;

        try {
            const normalizedProviderPatch = normalizeProviderPatch(data);
            const run = () =>
                updateProvider({
                    id: providerId,
                    providerPatch: normalizedProviderPatch,
                });
            await (attempt
                ? runProviderConfigurationAttempt(attempt, run)
                : runProviderConfiguration(
                      {
                          providerCategory: mapProviderCategory(
                              data.driver ?? editingProvider.value?.driver ?? ''
                          ),
                          entry: 'settings',
                      },
                      run
                  ));
            patchProvider(providerId, normalizedProviderPatch);
            showEditDialog.value = false;
            await refreshSelectedProviderModelsAfterConfigChange();
        } catch (err) {
            alert.error(administrationMessage(err, t('settings.ai.saveFailed')));
        }
    };

    const handleDeleteProvider = async (providerId: number) => {
        try {
            const provider = providers.value.find((item) => item.id === providerId);
            if (!provider) {
                throw new Error(t('settings.ai.providerNotFound'));
            }

            await deleteProvider({ id: providerId });
            providers.value = providers.value.filter((item) => item.id !== providerId);
            removeCachedModels(providerId);
            await ensureProviderSelected();
            if (editingProvider.value?.id === providerId) showEditDialog.value = false;
            alert.success(t('settings.ai.deleteSucceeded'));
        } catch (err) {
            alert.error(administrationMessage(err, t('settings.ai.deleteFailed')));
        }
    };

    // 模型操作
    const handleCreateModel = async (data: NewModel) => {
        try {
            const createdModel = await createModel(data);
            addedModelId.value = createdModel.id;
            const provider = providers.value.find((item) => item.id === createdModel.provider_id);
            if (provider) {
                const providerModels = modelsCache.value.get(createdModel.provider_id) || [];
                setCachedModels(createdModel.provider_id, [
                    ...providerModels,
                    toModelWithProvider(createdModel, provider),
                ]);
            } else if (selectedProviderId.value) {
                await loadModelsForProvider(selectedProviderId.value, true);
            }
            await nextTick();
            addedModelId.value = null;
            await broadcastModelsUpdated();
            alert.success(t('settings.ai.createSucceeded'));
        } catch (err) {
            alert.error(administrationMessage(err, t('settings.ai.createFailed')));
        }
    };

    const handleUpdateModel = async (id: number, data: ModelPatch) => {
        try {
            await updateModel({ id, modelPatch: data });
            patchCachedModel(id, data);
            await broadcastModelsUpdated();
            alert.success(t('common.saved'));
        } catch (err) {
            alert.error(administrationMessage(err, t('settings.ai.saveFailed')));
        }
    };

    const handleDeleteModel = async (id: number, silent = false) => {
        try {
            await deleteModel({ id });
            removeCachedModel(id);
            await broadcastModelsUpdated();
            if (defaultModelId.value === id) {
                defaultModelId.value = null;
                defaultModelProviderId.value = null;
            }
            if (!silent) {
                alert.success(t('settings.ai.deleteSucceeded'));
            }
        } catch (err) {
            alert.error(administrationMessage(err, t('settings.ai.deleteFailed')));
        }
    };

    const handleSetDefaultModel = async (id: number) => {
        try {
            const nextDefaultModel = findCachedModel(id);
            const providerId = nextDefaultModel?.provider_id ?? selectedProviderId.value;
            const provider = providers.value.find((item) => item.id === providerId);
            if (!provider) {
                throw new Error(t('settings.ai.providerNotFound'));
            }

            let didEnableProvider = false;
            if (provider.enabled === 0) {
                await updateProvider({ id: provider.id, providerPatch: { enabled: 1 } });
                patchProvider(provider.id, { enabled: 1 });
                setCachedModels(
                    provider.id,
                    (modelsCache.value.get(provider.id) ?? []).map((model) => ({
                        ...model,
                        provider_enabled: 1,
                    }))
                );
                didEnableProvider = true;
            }

            try {
                await setDefaultModel({ modelId: id });
            } catch (err) {
                // Provider activation is already persisted even if the default write fails.
                if (didEnableProvider) {
                    await broadcastModelsUpdated();
                }
                throw err;
            }
            defaultModelId.value = id;
            defaultModelProviderId.value = provider.id;

            const nextCache = new Map(modelsCache.value);
            for (const [providerId, providerModels] of nextCache.entries()) {
                nextCache.set(
                    providerId,
                    providerModels.map((model) => ({
                        ...model,
                        is_default: model.id === id ? 1 : 0,
                    }))
                );
            }
            modelsCache.value = nextCache;

            await nextTick();
            if (selectedProviderId.value === provider.id && defaultModelId.value === id) {
                modelListRef.value?.scrollToDefaultModel?.(id);
            }

            await broadcastModelsUpdated();
            alert.success(t('settings.ai.setSucceeded'));
        } catch (err) {
            alert.error(administrationMessage(err, t('settings.ai.setFailed')));
        }
    };

    function resolveRefreshModelsNotifications(
        options: boolean | RefreshModelsNotificationOptions
    ): Required<RefreshModelsNotificationOptions> {
        if (typeof options === 'boolean') {
            return {
                success: !options,
                failure: !options,
                empty: !options,
            };
        }

        return {
            ...DEFAULT_REFRESH_MODELS_NOTIFICATIONS,
            ...options,
        };
    }

    async function refreshSelectedProviderModelsAfterConfigChange(): Promise<void> {
        if (lifetime.signal.aborted) return;
        await handleRefreshModels(AUTO_REFRESH_MODELS_NOTIFICATIONS);
    }

    // 刷新模型列表
    const handleRefreshModels = async (
        options: boolean | RefreshModelsNotificationOptions = {}
    ) => {
        if (
            lifetime.signal.aborted ||
            !selectedProviderId.value ||
            !selectedProvider.value ||
            !isLanguageDriver(selectedProvider.value.driver)
        )
            return;

        const notifications = resolveRefreshModelsNotifications(options);
        const currentProviderId = selectedProviderId.value;
        refreshingProviderId.value = currentProviderId;

        try {
            refreshing.value = true;
            const provider = await findProviderById({ id: currentProviderId });
            if (!provider) {
                if (notifications.failure) alert.error(t('settings.ai.providerNotFound'));
                return;
            }

            if (refreshingProviderId.value !== currentProviderId) {
                return;
            }

            let fetchedModels;
            try {
                fetchedModels = await discovery.listModels(currentProviderId, {
                    signal: lifetime.signal,
                });
            } catch (error) {
                if (refreshingProviderId.value !== currentProviderId) {
                    return;
                }

                throw error;
            }

            // 避免展示错误
            if (refreshingProviderId.value !== currentProviderId) {
                return;
            }

            if (fetchedModels.length === 0) {
                if (notifications.empty) alert.info(t('settings.ai.noModelsFetched'));
                return;
            }

            // 避免展示错误
            if (refreshingProviderId.value !== currentProviderId) {
                return;
            }

            const { addedCount } = await persistRefreshedModels({
                providerId: provider.id,
                models: fetchedModels,
            });

            // 避免展示错误
            if (refreshingProviderId.value !== currentProviderId) {
                return;
            }

            await loadModelsForProvider(currentProviderId, true); // 强制刷新缓存
            await broadcastModelsUpdated();
            if (notifications.success) {
                alert.success(t('settings.ai.refreshModelsSucceeded', { count: addedCount }));
            }
        } catch (err) {
            if (refreshingProviderId.value !== currentProviderId) {
                return;
            }

            log.error('Failed to refresh models:', err);
            if (notifications.failure) {
                alert.error(t('settings.ai.refreshModelsFailed', { error: String(err) }));
            }
        } finally {
            if (refreshingProviderId.value === currentProviderId) {
                refreshing.value = false;
                refreshingProviderId.value = null;
            }
        }
    };

    const metadataUpdatedText = computed(() => {
        if (!metadataUpdatedAt.value) return t('settings.dataManagement.lastUpdatedNone');
        const date = new Date(metadataUpdatedAt.value);
        return t('settings.dataManagement.lastUpdated', {
            time: Number.isNaN(date.getTime()) ? metadataUpdatedAt.value : formatDateTime(date),
        });
    });

    async function refreshMetadata(manual = false) {
        if (lifetime.signal.aborted || updatingMetadata.value) return;
        updatingMetadata.value = true;
        try {
            const missing = await metadata.isMissing({ signal: lifetime.signal });
            const result = await metadata.refresh({ force: manual, signal: lifetime.signal });

            if (lifetime.signal.aborted) return;
            if (result.status === 'updated') {
                const providerIds = [...modelsCache.value.keys()];
                const refreshedModels = await Promise.all(
                    providerIds.map(async (providerId) => ({
                        providerId,
                        models: await findModelsWithProvider({ providerId }),
                    }))
                );
                if (lifetime.signal.aborted) return;
                for (const { providerId, models } of refreshedModels) {
                    if (modelsCache.value.has(providerId)) setCachedModels(providerId, models);
                }
            } else if (missing) {
                log.warn('[AiServicesView] llm-metadata is still empty');
            }
            const updatedAt = await metadata.readLastUpdatedAt({ signal: lifetime.signal });
            if (lifetime.signal.aborted) return;
            metadataUpdatedAt.value = updatedAt;
            if (manual) {
                alert.success(
                    t(
                        result.status === 'unchanged'
                            ? 'settings.dataManagement.modelDatabaseAlreadyUpToDate'
                            : 'settings.dataManagement.modelDatabaseUpdated'
                    )
                );
            }
        } catch (error) {
            if (lifetime.signal.aborted) return;
            log.error('[AiServicesView] Failed to check or update llm-metadata:', error);
            if (manual) alert.error(t('settings.dataManagement.updateModelDatabaseFailed'));
        } finally {
            if (!lifetime.signal.aborted) updatingMetadata.value = false;
        }
    }

    onMounted(async () => {
        void refreshMetadata();
        const unlisten = await eventService.on(AppEvent.AI_MODELS_UPDATED, async (payload) => {
            // Local actions already patch state; reloading would reset the list and scroll.
            if (payload.sourceId === instanceId) return;
            await loadProviders();
        });

        if (lifetime.signal.aborted) {
            unlisten();
            return;
        }
        unlistenAiModelsUpdated = unlisten;
        await loadProviders();
    });

    onUnmounted(() => {
        lifetime.abort();
        refreshingProviderId.value = null;
        const editAttempt = pendingEditConfiguration.value;
        const addAttempt = pendingAddConfiguration.value;
        pendingEditConfiguration.value = null;
        pendingAddConfiguration.value = null;
        void editAttempt?.abandon().catch(() => {});
        void addAttempt?.abandon().catch(() => {});
        unlistenAiModelsUpdated?.();
        unlistenAiModelsUpdated = null;
    });
</script>

<template>
    <div class="flex h-full bg-surface-raised">
        <ProviderList
            ref="providerListRef"
            :providers="providers"
            :added-provider-id="addedProviderId"
            :selected-provider-id="selectedProviderId"
            :default-model-provider-ids="defaultModelProviderIds"
            :updating-metadata="updatingMetadata"
            :metadata-updated-text="metadataUpdatedText"
            @select="selectProvider"
            @toggle-enabled="toggleProviderEnabled"
            @add-custom="handleAddCustomProvider"
            @validation-error="handleValidationError"
            @context-menu="handleProviderContextMenu"
            @refresh-metadata="refreshMetadata(true)"
        />

        <div
            ref="contentScrollRef"
            class="settings-scrollbar settings-scroll-fade min-w-0 flex-1 overflow-y-auto"
            :style="scrollFadeStyle"
        >
            <LoadingState v-if="loading" variant="brand" fill="min" />

            <div v-else-if="error" class="flex h-full items-center justify-center">
                <div class="settings-card text-text-secondary">
                    <p class="font-medium text-text-heading">{{ t('settings.ai.loadFailed') }}</p>
                    <p class="mt-1 text-sm">{{ error }}</p>
                    <Button variant="strong" class="mt-4" @click="() => loadProviders()">
                        {{ t('common.retry') }}
                    </Button>
                </div>
            </div>

            <div v-else class="settings-page-wide">
                <div class="space-y-8">
                    <div
                        v-if="selectedProvider"
                        data-testid="settings-provider-header"
                        class="flex min-h-[64px] flex-wrap items-center justify-between gap-6"
                    >
                        <div
                            data-testid="settings-provider-identity"
                            class="flex min-w-0 items-center gap-4"
                        >
                            <BadgedLogo
                                :logo="selectedProvider.logo"
                                :name="selectedProvider.name"
                                size="large"
                                :show-badge="selectedProvider.is_builtin === 1"
                            />

                            <div data-testid="settings-provider-copy" class="min-w-0 self-center">
                                <div
                                    data-testid="settings-provider-title-row"
                                    class="flex flex-wrap items-center gap-2"
                                >
                                    <h1 class="settings-page-title">
                                        {{ selectedProvider.name }}
                                    </h1>
                                    <span
                                        v-if="selectedProvider.is_builtin !== 1"
                                        data-testid="settings-provider-driver-badge"
                                        class="rounded-full bg-surface-sunken px-2.5 py-1 text-xs font-medium text-text-secondary ring-1 ring-border"
                                    >
                                        {{ selectedProviderDriverLabel }}
                                    </span>
                                </div>
                            </div>
                        </div>

                        <div class="flex items-center gap-3">
                            <Button
                                v-if="!selectedProvider.is_builtin"
                                :aria-label="t('settings.ai.editProvider.title')"
                                variant="ghost-neutral"
                                data-testid="settings-provider-edit-button"
                                @click="handleEditProvider"
                            >
                                <AppIcon name="edit" class="h-5 w-5" />
                            </Button>
                        </div>
                    </div>

                    <MotionContent :content-key="selectedProviderId">
                        <div class="space-y-8">
                            <ProviderConfig
                                v-if="selectedProvider"
                                :key="selectedProvider.id"
                                :provider="selectedProvider"
                                data-settings-search-target="provider-config"
                                @update="handleUpdateProvider"
                            />

                            <ModelList
                                v-if="selectedProvider && isLanguageDriver(selectedProvider.driver)"
                                ref="modelListRef"
                                :provider-id="selectedProvider.id"
                                :models="selectedProviderModels"
                                :added-model-id="addedModelId"
                                :default-model-id="defaultModelId"
                                :provider="selectedProvider"
                                data-settings-search-target="models"
                                :refreshing="refreshing"
                                @create="handleCreateModel"
                                @update="handleUpdateModel"
                                @delete="handleDeleteModel"
                                @set-default="handleSetDefaultModel"
                                @refresh="handleRefreshModels"
                            />
                        </div>
                    </MotionContent>
                    <ModelPurposeSettings :providers="providers" />
                </div>
            </div>
        </div>

        <ProviderFormDialog
            v-if="isAddDialogMounted"
            mode="create"
            :open="showAddDialog"
            @create="handleCreateProvider"
            @cancel="showAddDialog = false"
            @closed="handleAddDialogClosed"
        />

        <ProviderFormDialog
            v-if="isEditDialogMounted && editingProvider"
            mode="edit"
            :open="showEditDialog"
            :provider="editingProvider"
            @update="handleUpdateProviderInfo"
            @cancel="showEditDialog = false"
            @closed="handleEditDialogClosed"
        />
    </div>
</template>
