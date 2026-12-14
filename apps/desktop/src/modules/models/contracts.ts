import type {
    AiProvider,
    AiProviderConfig,
    AiRequestOptions,
    AssistantImageProjection,
    ModelDiagnostic,
    ModelInfo,
    ModelsHost,
    ProviderDriver,
} from '@touchai/models/contracts';

export interface ConnectionProfile {
    providerId?: number;
    driver: ProviderDriver;
    providerAdapter?: 'magpie';
    apiEndpoint: string;
    apiKey?: string;
    config: AiProviderConfig['config'];
    updatedAt?: string | null;
}

export interface ProviderConnectionState extends ConnectionProfile {
    enabled: boolean;
    name?: string;
}

export interface ModelSummary {
    modelDbId: number;
    providerId: number;
    providerName: string;
    modelId: string;
    modelName: string;
}

/** Host-only user configuration snapshot, distinct from a row and a provider request. */
export interface ConfiguredModel {
    summary: ModelSummary;
    connection: ConnectionProfile;
    capabilities: {
        operation?: 'language' | 'image';
        imageControls?: ReturnType<typeof import('@touchai/models/catalog').imageControls>;
        contextLimit: number | null;
        outputLimit: number | null;
        supportsImages: boolean;
        supportsFiles: boolean;
        supportsTools: boolean;
        supportsReasoning: boolean;
        reasoningOptions: AiRequestOptions['reasoningOptions'];
        speedModes: NonNullable<AiRequestOptions['speedModes']>;
        preserveReasoningCache: boolean;
    };
}

export interface ConnectionResources {
    remoteRefs: ModelsHost['remoteRefs'];
    resourceKey(attachmentId: number): string | undefined;
    dispose(): void;
}

export interface ConfiguredModelConnection {
    readonly connectionKey: string;
    isCurrent?(): Promise<boolean>;
    readonly providerId?: number;
    provider: AiProvider;
    resourceKey(attachmentId: number): string | undefined;
    dispose(): void;
}

export interface ModelsModuleHost {
    createProvider(options: {
        driver: ProviderDriver;
        config: AiProviderConfig;
        host: ModelsHost;
        providerAdapter?: ConnectionProfile['providerAdapter'];
    }): AiProvider;
    fetch: ModelsHost['fetch'];
    readConnectionState(providerId: number): Promise<ProviderConnectionState | null>;
    classifyModels?(models: readonly ModelInfo[], signal?: AbortSignal): Promise<ModelInfo[]>;
    createResources(options: {
        providerId?: number;
        bindingUpdatedAt: string | null;
        isCurrentBinding(): Promise<boolean>;
    }): ConnectionResources;
    resolveAssistantImage?(
        profile: ConnectionProfile,
        asset: Parameters<NonNullable<ModelsHost['resolveAssistantImage']>>[0],
        context: { model: string; signal: AbortSignal }
    ): Promise<AssistantImageProjection>;
    resolveAssistantImagePath?(
        profile: ConnectionProfile,
        asset: Parameters<NonNullable<ModelsHost['resolveAssistantImagePath']>>[0],
        context: { signal: AbortSignal }
    ): Promise<string>;
    diagnostics?(event: ModelDiagnostic): void;
}

export interface ModelMetadataRefreshResult {
    status: 'updated' | 'unchanged' | 'skipped' | 'failed';
    reason?: string;
}
