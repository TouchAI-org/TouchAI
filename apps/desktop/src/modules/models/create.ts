import type {
    AiProvider,
    AiRequestOptions,
    ModelInfo,
    ModelOperation,
    ModelSpeedMode,
    ProviderReasoningInput,
    SelectableReasoningLevel,
} from '@touchai/models/contracts';
import { parseReasoningOptions } from '@touchai/models/contracts';

import { awaitAbortable } from '@/utils/abort';

import type { ConfiguredModelConnection, ConnectionProfile, ModelsModuleHost } from './contracts';
import { type ModelOption, readDeclaredSpeedModes } from './display';
import { ModelConfigurationError } from './errors';
import { getModelReasoning } from './reasoning';

function sameConnection(left: ConnectionProfile, right: ConnectionProfile): boolean {
    return (
        left.driver === right.driver &&
        left.providerAdapter === right.providerAdapter &&
        left.apiEndpoint === right.apiEndpoint &&
        left.apiKey === right.apiKey &&
        JSON.stringify(left.config) === JSON.stringify(right.config)
    );
}

export function createModelsModule(inputHost: ModelsModuleHost) {
    const host: ModelsModuleHost = Object.freeze({
        createProvider: inputHost.createProvider.bind(inputHost),
        fetch: inputHost.fetch.bind(inputHost),
        readConnectionState: inputHost.readConnectionState.bind(inputHost),
        classifyModels: inputHost.classifyModels?.bind(inputHost),
        createResources: inputHost.createResources.bind(inputHost),
        resolveAssistantImage: inputHost.resolveAssistantImage?.bind(inputHost),
        resolveAssistantImagePath: inputHost.resolveAssistantImagePath?.bind(inputHost),
        diagnostics: inputHost.diagnostics?.bind(inputHost),
    });
    const connections = new Set<ConfiguredModelConnection>();
    const active = new Set<{
        profile: ConnectionProfile;
        connection: ConfiguredModelConnection;
        leases: number;
    }>();
    let disposed = false;
    function openConnection(
        input: ConnectionProfile,
        purpose: 'execution' | 'discovery',
        authorize?: () => Promise<void>
    ): ConfiguredModelConnection {
        if (disposed) throw new Error('Models module disposed');
        const profile = structuredClone(input);
        let released = false;
        const isCurrentBinding = async () => {
            if (profile.providerId === undefined || released || disposed) return false;
            const state = await host.readConnectionState(profile.providerId);
            return (
                state !== null &&
                state.enabled &&
                sameConnection(profile, state) &&
                !released &&
                !disposed
            );
        };
        const resources = host.createResources({
            providerId: profile.providerId,
            bindingUpdatedAt: profile.updatedAt ?? null,
            isCurrentBinding,
        });
        let provider: AiProvider;
        try {
            provider = host.createProvider({
                driver: profile.driver,
                providerAdapter: profile.providerAdapter,
                config: {
                    apiEndpoint: profile.apiEndpoint,
                    apiKey: profile.apiKey,
                    config: profile.config,
                },
                host: {
                    fetch: async (request, init) => {
                        if (profile.providerId !== undefined) {
                            const state = await host.readConnectionState(profile.providerId);
                            if (!state || (purpose === 'execution' && !state.enabled))
                                throw new ModelConfigurationError('PROVIDER_DISABLED');
                            if (!sameConnection(profile, state))
                                throw new ModelConfigurationError('PROVIDER_BINDING_REVOKED');
                        }
                        if (released || disposed) throw new Error('MODEL_CONNECTION_DISPOSED');
                        if (init?.signal?.aborted)
                            throw new DOMException('The request was aborted', 'AbortError');
                        await authorize?.();
                        if (released || disposed) throw new Error('MODEL_CONNECTION_DISPOSED');
                        init?.signal?.throwIfAborted();
                        return host.fetch(request, init);
                    },
                    resolveAssistantImage:
                        purpose === 'execution' && host.resolveAssistantImage
                            ? async (asset, context) => {
                                  if (!(await isCurrentBinding()))
                                      throw new ModelConfigurationError('PROVIDER_BINDING_REVOKED');
                                  return host.resolveAssistantImage!(profile, asset, context);
                              }
                            : undefined,
                    resolveAssistantImagePath:
                        purpose === 'execution' && host.resolveAssistantImagePath
                            ? async (asset, context) => {
                                  if (!(await isCurrentBinding()))
                                      throw new ModelConfigurationError('PROVIDER_BINDING_REVOKED');
                                  return host.resolveAssistantImagePath!(profile, asset, context);
                              }
                            : undefined,
                    remoteRefs: resources.remoteRefs,
                    diagnostics: host.diagnostics,
                },
            });
        } catch (error) {
            resources.dispose();
            throw error;
        }
        const connection: ConfiguredModelConnection = Object.freeze({
            connectionKey: crypto.randomUUID(),
            isCurrent: isCurrentBinding,
            providerId: profile.providerId,
            provider,
            resourceKey: (id: number) =>
                released || disposed ? undefined : resources.resourceKey(id),
            dispose() {
                if (released) return;
                released = true;
                try {
                    provider.dispose();
                } finally {
                    resources.dispose();
                    connections.delete(connection);
                }
            },
        });
        connections.add(connection);
        return connection;
    }
    function createConnection(input: ConnectionProfile, authorize?: () => Promise<void>) {
        return openConnection(input, 'execution', authorize);
    }
    return Object.freeze({
        createConnection,
        async getPickerCapabilities(models: readonly ModelOption[], hasTools: boolean) {
            const levels: Record<number, SelectableReasoningLevel[]> = {};
            const defaultLevels: Record<number, SelectableReasoningLevel> = {};
            const speedModes: Record<number, ModelSpeedMode[]> = {};
            const grouped = new Map<number, ModelOption[]>();
            for (const model of models) {
                if (model.provider_enabled !== 1) continue;
                const group = grouped.get(model.provider_id) ?? [];
                group.push(model);
                grouped.set(model.provider_id, group);
            }
            await Promise.all(
                [...grouped].map(async ([providerId, entries]) => {
                    const profile = await host.readConnectionState(providerId);
                    if (!profile?.enabled) return;
                    const connection = createConnection(profile);
                    try {
                        for (const model of entries) {
                            const reasoning = getModelReasoning(connection.provider, {
                                model: model.model_id,
                                supportsReasoning: model.reasoning === 1,
                                reasoningOptions: parseReasoningOptions(model.reasoning_options),
                                hasTools: model.tool_call === 1 && hasTools,
                            });
                            levels[model.id] = reasoning.levels;
                            if (reasoning.defaultLevel)
                                defaultLevels[model.id] = reasoning.defaultLevel;
                            speedModes[model.id] = connection.provider.getSpeedModes?.({
                                model: model.model_id,
                                speedModes: readDeclaredSpeedModes(model.upstream_metadata),
                            }) ?? ['standard'];
                        }
                    } finally {
                        connection.dispose();
                    }
                })
            );
            return { levels, defaultLevels, speedModes };
        },
        async discoverModels(
            providerId: number,
            signal?: AbortSignal,
            operations?: readonly ModelOperation[]
        ): Promise<ModelInfo[]> {
            if (disposed) throw new Error('Models module disposed');
            const profile = await awaitAbortable(
                () => host.readConnectionState(providerId),
                signal
            );
            signal?.throwIfAborted();
            if (!profile) throw new ModelConfigurationError('MODEL_NOT_FOUND');
            // Administrative discovery never exposes an executable disabled-profile connection.
            const connection = openConnection(profile, 'discovery');
            const cancel = () => connection.dispose();
            signal?.addEventListener('abort', cancel, { once: true });
            try {
                const models = await awaitAbortable(
                    () => connection.provider.listModels({ operations }),
                    signal
                );
                return host.classifyModels
                    ? await awaitAbortable(() => host.classifyModels!(models, signal), signal)
                    : models;
            } finally {
                signal?.removeEventListener('abort', cancel);
                connection.dispose();
            }
        },
        acquireConnection(input: ConnectionProfile): ConfiguredModelConnection {
            if (disposed) throw new Error('Models module disposed');
            let entry = [...active].find(
                (entry) =>
                    entry.profile.providerId === input.providerId &&
                    sameConnection(entry.profile, input)
            );
            if (!entry) {
                entry = {
                    profile: structuredClone(input),
                    connection: createConnection(input),
                    leases: 0,
                };
                active.add(entry);
            }
            const owned = entry;
            owned.leases++;
            let released = false;
            const requireLive = () => {
                if (released || disposed) throw new Error('MODEL_CONNECTION_DISPOSED');
            };
            const provider = owned.connection.provider;
            const guarded = <Input, Output>(operation?: (input: Input) => Promise<Output>) =>
                operation
                    ? async (input: Input): Promise<Output> => {
                          requireLive();
                          const result = await operation(input);
                          requireLive();
                          return result;
                      }
                    : undefined;
            const leaseProvider: AiProvider = Object.freeze({
                name: provider.name,
                driver: provider.driver,
                operations: provider.operations
                    ? Object.freeze({
                          language: provider.operations.language
                              ? {
                                    request: (options: AiRequestOptions) =>
                                        leaseProvider.request(options),
                                    stream: (options: AiRequestOptions) =>
                                        leaseProvider.stream(options),
                                }
                              : undefined,
                          decision: guarded(provider.operations.decision),
                          embedding: guarded(provider.operations.embedding),
                          rerank: guarded(provider.operations.rerank),
                          image: guarded(provider.operations.image),
                      })
                    : undefined,
                async request(options: AiRequestOptions) {
                    requireLive();
                    const response = await provider.request(options);
                    requireLive();
                    return response;
                },
                async *stream(options: AiRequestOptions) {
                    requireLive();
                    for await (const chunk of provider.stream(options)) {
                        requireLive();
                        yield chunk;
                    }
                },
                async testConnection() {
                    requireLive();
                    const result = await provider.testConnection();
                    requireLive();
                    return result;
                },
                async listModels(options: Parameters<AiProvider['listModels']>[0]) {
                    requireLive();
                    const result = await provider.listModels(options);
                    requireLive();
                    return result;
                },
                getApiTargets() {
                    requireLive();
                    return provider.getApiTargets();
                },
                getReasoningLevels(options: ProviderReasoningInput) {
                    requireLive();
                    return provider.getReasoningLevels?.(options) ?? [];
                },
                classifyError: provider.classifyError?.bind(provider),
                dispose: release,
            });
            function release(): void {
                if (released) return;
                released = true;
                if (--owned.leases === 0) {
                    active.delete(owned);
                    owned.connection.dispose();
                }
            }
            return Object.freeze({
                isCurrent: async () =>
                    !released && !disposed && !!(await owned.connection.isCurrent?.()),
                connectionKey: owned.connection.connectionKey,
                providerId: owned.connection.providerId,
                provider: leaseProvider,
                resourceKey: (id: number) =>
                    released || disposed ? undefined : owned.connection.resourceKey(id),
                dispose: release,
            });
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            for (const connection of [...connections]) connection.dispose();
            active.clear();
        },
    });
}

export type ModelsModule = ReturnType<typeof createModelsModule>;
