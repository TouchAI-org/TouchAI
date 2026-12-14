import type { ModelWithProvider } from '@database/queries/models';
import {
    findDefaultModelWithProvider,
    findModelByProviderAndModelId,
    setDefaultModel,
    updateModelLastUsed,
} from '@database/queries/models';
import {
    isLanguageProviderDriver,
    parseLanguageProviderDriver,
    parseModelModalities,
    parseProviderConfigJson,
} from '@touchai/models/catalog';
import { AiError, AiErrorCode, parseReasoningOptions } from '@touchai/models/contracts';

import { readConnectionState } from './connections.io';
import type { ConfiguredModel, ProviderConnectionState } from './contracts';
import { readDeclaredSpeedModes } from './display';
import { ModelConfigurationError } from './errors';
import { composerImageControls } from './imageControls.io';
import { withModelCatalogTypes } from './metadata/classification.io';
import { composerOperation, type ModelTypeSource } from './modelTypes';

async function modelSnapshot(
    model: ModelWithProvider & ModelTypeSource,
    state: ProviderConnectionState
): Promise<ConfiguredModel> {
    const driver = parseLanguageProviderDriver(model.provider_driver);
    const operation = composerOperation(model);
    if (!operation) throw new AiError(AiErrorCode.UNSUPPORTED_OPERATION);
    const imageControls = await composerImageControls(model);
    return {
        summary: {
            modelDbId: model.id,
            providerId: model.provider_id,
            providerName: model.provider_name,
            modelId: model.model_id,
            modelName: model.name,
        },
        connection: {
            providerId: model.provider_id,
            driver,
            providerAdapter: state.providerAdapter,
            apiEndpoint: model.api_endpoint,
            apiKey: model.api_key || undefined,
            config: parseProviderConfigJson(model.provider_config_json),
            updatedAt: state.updatedAt,
        },
        capabilities: {
            operation,
            ...(imageControls ? { imageControls } : {}),
            contextLimit: operation === 'image' ? null : model.context_limit,
            outputLimit: operation === 'image' ? null : model.output_limit,
            supportsImages:
                imageControls?.edit ??
                parseModelModalities(model.modalities).input.includes('image'),
            supportsFiles: operation === 'language' && model.attachment === 1,
            supportsTools: operation === 'language' && model.tool_call === 1,
            supportsReasoning: operation === 'language' && model.reasoning === 1,
            reasoningOptions:
                operation === 'image' ? undefined : parseReasoningOptions(model.reasoning_options),
            preserveReasoningCache:
                operation === 'language' &&
                (driver === 'anthropic' || driver === 'anthropic-compatible'),
            ...(operation === 'language'
                ? { speedModes: readDeclaredSpeedModes(model.upstream_metadata) }
                : {}),
        },
    };
}

export function createModelSelection() {
    async function get(reference?: {
        providerId?: number;
        modelId?: string;
    }): Promise<ConfiguredModel> {
        const explicit = reference?.providerId !== undefined && Boolean(reference.modelId);
        const model = explicit
            ? await findModelByProviderAndModelId({
                  providerId: reference!.providerId!,
                  modelId: reference!.modelId!,
              })
            : await findDefaultModelWithProvider();
        if (!model || !isLanguageProviderDriver(model.provider_driver))
            throw new ModelConfigurationError(explicit ? 'MODEL_NOT_FOUND' : 'NO_ACTIVE_MODEL');
        if (model.provider_enabled === 0) throw new ModelConfigurationError('PROVIDER_DISABLED');
        const state = await readConnectionState(model.provider_id);
        if (!state?.enabled) throw new ModelConfigurationError('PROVIDER_DISABLED');
        const snapshot = await modelSnapshot((await withModelCatalogTypes([model]))[0]!, state);
        if (!sameProfile(snapshot, state))
            throw new ModelConfigurationError('PROVIDER_BINDING_REVOKED');
        return snapshot;
    }
    const sameProfile = (model: ConfiguredModel, connection: ConfiguredModel['connection']) =>
        model.connection.driver === connection.driver &&
        model.connection.providerAdapter === connection.providerAdapter &&
        model.connection.apiEndpoint === connection.apiEndpoint &&
        model.connection.apiKey === connection.apiKey &&
        JSON.stringify(model.connection.config) === JSON.stringify(connection.config);

    return Object.freeze({
        get,
        async isCurrent(snapshot: ConfiguredModel): Promise<boolean> {
            let current: ConfiguredModel;
            try {
                current = await get({
                    providerId: snapshot.summary.providerId,
                    modelId: snapshot.summary.modelId,
                });
            } catch (error) {
                if (
                    error instanceof ModelConfigurationError ||
                    (error instanceof AiError && error.code === AiErrorCode.UNSUPPORTED_OPERATION)
                )
                    return false;
                throw error;
            }
            return (
                current.summary.modelDbId === snapshot.summary.modelDbId &&
                sameProfile(snapshot, current.connection) &&
                JSON.stringify(snapshot.capabilities) === JSON.stringify(current.capabilities)
            );
        },
        setDefault(modelDbId: number): Promise<void> {
            return setDefaultModel({ modelId: modelDbId });
        },
        touch(modelDbId: number): Promise<void> {
            return updateModelLastUsed({ id: modelDbId });
        },
    });
}

export type ModelSelection = ReturnType<typeof createModelSelection>;
