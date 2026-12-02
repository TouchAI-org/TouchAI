import type {
    ModelAssetReference,
    ModelDecisionRequest,
    ModelDecisionResult,
    ModelEmbeddingRequest,
    ModelEmbeddingResult,
    ModelImageRequest,
    ModelRerankRequest,
    ModelRerankResult,
    OperationResult,
} from '@touchai/models/contracts';
import { inject, type InjectionKey } from 'vue';

import type { ModelPurpose, ModelPurposeSettings } from '@/modules/models/public';
export type { ModelPurpose } from '@/modules/models/public';
export {
    createPurposeBinding,
    modelPurposes,
    purposeModels,
    readPurposeBinding,
    supportsPurpose,
} from '@/modules/models/public';
export type { ModelAssetReference } from '@touchai/models/contracts';
type Input<T> = Omit<T, 'model' | 'providerOptions'>;
export interface ModelOperationsApi {
    decision(input: Input<ModelDecisionRequest>): Promise<ModelDecisionResult>;
    embedding(input: Input<ModelEmbeddingRequest>): Promise<ModelEmbeddingResult>;
    rerank(input: Input<ModelRerankRequest>): Promise<ModelRerankResult>;
    image(
        input: Input<ModelImageRequest>
    ): Promise<OperationResult & { images: ModelAssetReference[] }>;
    preview(asset: ModelAssetReference): Promise<string>;
    saveOriginal(asset: ModelAssetReference): Promise<boolean>;
}
export const modelOperationsKey: InjectionKey<ModelOperationsApi> = Symbol(
    'touchai.models.operations'
);
export const modelPurposeSettingsKey: InjectionKey<ModelPurposeSettings> =
    Symbol('touchai.models.purposes');
export interface ModelPurposeAvailability {
    observe(purpose: ModelPurpose, changed: (configured: boolean) => void): () => void;
}
export const modelPurposeAvailabilityKey: InjectionKey<ModelPurposeAvailability> = Symbol(
    'touchai.models.purposeAvailability'
);
export function useModelOperations() {
    const api = inject(modelOperationsKey);
    if (!api) throw new Error('MAIN_EXECUTION_HOST_REQUIRED');
    return api;
}
export function useModelPurposeSettings() {
    const api = inject(modelPurposeSettingsKey);
    if (!api) throw new Error('SETTINGS_UNAVAILABLE');
    return api;
}
