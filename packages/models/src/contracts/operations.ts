import { AiError, AiErrorCode } from './errors';
import type { AiRequestOptions, AiResponse, AiStreamChunk, JsonObject, JsonValue } from './message';
import type { AiProvider } from './model';

export type ModelOperation = keyof ModelOperations;

export interface OperationOptions {
    model: string;
    signal?: AbortSignal;
    providerOptions?: Record<string, JsonObject>;
}

export interface OperationUsage {
    inputTokens?: number;
    outputTokens?: number;
    images?: number;
}

export interface OperationResult {
    requestedModel: string;
    servedModel?: string;
    usage: OperationUsage;
    warnings: { code: string; message?: string }[];
}

/** Bytes exist only at the transport/publication boundary, never in a checkpoint. */
export interface ModelMedia {
    id: string;
    mediaType: string;
    data: Uint8Array;
    providerOptions?: Record<string, JsonObject>;
}

/** Opaque host-owned identity. It is neither a filesystem path nor a provider file ID. */
export interface ModelAssetReference {
    key: string;
    mediaType: string;
    name: string;
    size: number;
}

export type DecisionContent = string | JsonObject | JsonValue[];
export type ModelDecisionQuestion =
    | {
          type: 'boolean';
          instructions: DecisionContent;
          criteria?: { true: DecisionContent; false: DecisionContent };
      }
    | {
          type: 'choice';
          instructions: DecisionContent;
          criteria: Record<string, DecisionContent | null>;
      }
    | { type: 'score'; instructions: DecisionContent; criteria: (DecisionContent | null)[] }
    | { type: 'box'; instructions: DecisionContent };

export type ModelDecisionAnswer =
    | { type: 'boolean'; probability: number }
    | { type: 'choice'; choice: string; probabilities?: Record<string, number> }
    | { type: 'score'; score: number; probabilities?: Record<string, number> }
    | { type: 'box'; box: { top: number; bottom: number; left: number; right: number } };

export interface ModelDecisionRequest extends OperationOptions {
    /** Native by default. Emulation is explicit and never a failure fallback. */
    mode?: 'native' | 'emulated';
    state:
        | string
        | JsonObject
        | Array<
              | { type: 'text'; text: string }
              | { type: 'json'; value: JsonValue }
              | { type: 'file'; mediaType: string; data: Uint8Array }
          >;
    questions: Record<string, ModelDecisionQuestion>;
}

export interface ModelDecisionResult extends OperationResult {
    mode: 'native' | 'emulated';
    answers: Record<string, ModelDecisionAnswer>;
    /** Provider statistics, not calibrated probabilities of correctness. */
    providerMetadata?: Record<string, JsonObject>;
}

export interface ModelEmbeddingRequest extends OperationOptions {
    values: string[];
    dimensions?: number;
    purpose?: 'query' | 'document';
}

export interface ModelEmbeddingResult extends OperationResult {
    vectors: number[][];
    dimensions: number;
    encoding: { purpose?: 'query' | 'document'; providerOptions?: Record<string, JsonObject> };
}

export interface ModelRerankRequest extends OperationOptions {
    query: string;
    documents: { id: string; text: string }[];
    topN?: number;
}

export interface ModelRerankResult extends OperationResult {
    ranking: { id: string; index: number; score: number }[];
    scoreKind: 'relevance';
}

export interface ModelImageRequest extends OperationOptions {
    prompt: string;
    images?: Uint8Array[];
    mask?: Uint8Array;
    count?: number;
    size?: `${number}x${number}`;
    aspectRatio?: `${number}:${number}`;
    seed?: number;
}

export interface ModelImageResult extends OperationResult {
    images: ModelMedia[];
}

/** Optional ports describe adapter support, not model-specific availability. */
export interface ModelOperations {
    language?: {
        request(options: AiRequestOptions): Promise<AiResponse>;
        stream(options: AiRequestOptions): AsyncIterable<AiStreamChunk>;
    };
    decision?: (options: ModelDecisionRequest) => Promise<ModelDecisionResult>;
    embedding?: (options: ModelEmbeddingRequest) => Promise<ModelEmbeddingResult>;
    rerank?: (options: ModelRerankRequest) => Promise<ModelRerankResult>;
    image?: (options: ModelImageRequest) => Promise<ModelImageResult>;
}

export function requireModelOperation<K extends ModelOperation>(
    provider: AiProvider,
    operation: K
): NonNullable<ModelOperations[K]> {
    const port = provider.operations?.[operation];
    if (!port)
        throw new AiError(AiErrorCode.UNSUPPORTED_OPERATION, {
            driver: provider.driver,
            operation,
        });
    return port;
}

export interface OperationCapabilities {
    input?: string[];
    output?: string[];
    contextLimit?: number;
    maxBatchSize?: number;
    dimensions?: number[];
    questionTypes?: ModelDecisionQuestion['type'][];
    imageModes?: ('generate' | 'edit')[];
}

export type ModelOperationCapabilities = Partial<Record<ModelOperation, OperationCapabilities>>;
