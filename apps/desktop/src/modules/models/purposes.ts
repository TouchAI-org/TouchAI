import type { ModelCatalogType, ModelInfo, ProviderDriver } from '@touchai/models/contracts';

import { sha256Text } from '@/utils/hash';

export const modelPurposes = [
    'decision',
    'decision-emulated',
    'embedding',
    'rerank',
    'image',
] as const;
export type ModelPurpose = (typeof modelPurposes)[number];
const drivers: Record<ModelPurpose, readonly ProviderDriver[]> = {
    decision: ['typesafe', 'openai'],
    'decision-emulated': [
        'openai',
        'openai-compatible',
        'anthropic',
        'anthropic-compatible',
        'google',
    ],
    embedding: ['openai', 'openai-compatible', 'google'],
    rerank: ['cohere'],
    image: ['openai', 'openai-compatible', 'google'],
};
export function supportsPurpose(driver: ProviderDriver, purpose: ModelPurpose): boolean {
    return drivers[purpose].includes(driver);
}
export function purposeModels(models: readonly ModelInfo[], purpose: ModelPurpose): ModelInfo[] {
    const operation = purpose === 'decision-emulated' ? 'language' : purpose;
    const hint: Partial<Record<ModelPurpose, ModelCatalogType>> = {
        'decision-emulated': 'chat',
        embedding: 'embedding',
        rerank: 'reranking',
        image: 'image',
    };
    // A type is non-exhaustive: prioritize it, but never hide another possible operation.
    const declared: ModelInfo[] = [];
    const suggested: ModelInfo[] = [];
    const unknown: ModelInfo[] = [];
    for (const model of models) {
        if (model.capabilities?.operations) {
            if (operation in model.capabilities.operations) declared.push(model);
        } else if (hint[purpose] !== undefined && model.catalogType === hint[purpose]) {
            suggested.push(model);
        } else {
            unknown.push(model);
        }
    }
    return [...declared, ...suggested, ...unknown];
}
export interface BindingDestination {
    providerId?: number;
    driver: ProviderDriver;
    apiEndpoint: string;
}
export function readPurposeBinding(value: string) {
    const match = /^([1-9]\d*):([a-f0-9]{64}):(\S{1,512})$/u.exec(value);
    return match && Number.isSafeInteger(Number(match[1]))
        ? { providerId: Number(match[1]), model: match[3]! }
        : null;
}
export async function createPurposeBinding(
    profile: BindingDestination,
    modelId: string
): Promise<string> {
    const destination = await sha256Text(
        JSON.stringify([profile.driver, profile.apiEndpoint.trim()])
    );
    const value = `${profile.providerId}:${destination}:${modelId.trim()}`;
    if (!readPurposeBinding(value)) throw new Error('INVALID_CONFIG');
    return value;
}
export interface ModelPurposeSettings {
    read(purpose: ModelPurpose): Promise<string>;
    write(purpose: ModelPurpose, value: string): Promise<void>;
}
