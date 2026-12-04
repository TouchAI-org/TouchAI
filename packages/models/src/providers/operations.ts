import { Experimental_DecisionLanguageModel } from '@ai-sdk/provider-utils/experimental-decision';
import {
    type EmbeddingModel,
    embedMany,
    experimental_decide as decide,
    type Experimental_DecisionModel,
    generateImage,
    type ImageModel,
    type LanguageModel,
    rerank,
    type RerankingModel,
    wrapEmbeddingModel,
} from 'ai';

import { AiError, AiErrorCode } from '../contracts/errors';
import type {
    ModelDecisionRequest,
    ModelEmbeddingRequest,
    ModelOperations,
    OperationResult,
} from '../contracts/operations';
import { toJsonObjectRecord } from '../encoding/utils';

export interface OperationModels {
    decision?(request: ModelDecisionRequest): Exclude<Experimental_DecisionModel, string>;
    emulatedDecision?(id: string): LanguageModel;
    emulatedDecisionOptions?(
        request: ModelDecisionRequest
    ): Pick<Parameters<typeof decide>[0], 'reasoning' | 'providerOptions'>;
    embedding?(id: string): Exclude<EmbeddingModel, string>;
    image?(id: string): Exclude<ImageModel, string>;
    rerank?(id: string): Exclude<RerankingModel, string>;
    embeddingOptions?(request: ModelEmbeddingRequest): ModelEmbeddingRequest['providerOptions'];
}

type Run = <T>(
    signal: AbortSignal | undefined,
    action: (signal: AbortSignal) => Promise<T>
) => Promise<T>;

function invalid(message: string): never {
    throw new AiError(AiErrorCode.INVALID_RESPONSE, undefined, message);
}

function requireInput(condition: boolean, message: string): void {
    if (!condition) throw new AiError(AiErrorCode.UNSUPPORTED_INPUT, undefined, message);
}

function warnings(
    values: readonly { type: string; feature?: string; message?: string }[]
): OperationResult['warnings'] {
    return values.map((value) => ({ code: value.type, message: value.feature ?? value.message }));
}

function servedModel(responses: readonly unknown[]): string | undefined {
    const names = new Set<string>();
    for (const response of responses) {
        if (!response || typeof response !== 'object') continue;
        const body = (response as { body?: unknown }).body;
        if (body && typeof body === 'object' && 'model' in body && typeof body.model === 'string')
            names.add(body.model);
    }
    if (names.size > 1) invalid('Operation batches were served by different models');
    return [...names][0];
}

function tokenCount(value: number | undefined): number | undefined {
    return value !== undefined && Number.isFinite(value) && value >= 0 ? value : undefined;
}

// The OpenAI adapters return vectors in wire order and omit the input indexes.
// Reorder each SDK batch before embedMany concatenates it with the next one.
export function withEmbeddingIndexes(model: Parameters<typeof wrapEmbeddingModel>[0]['model']) {
    return wrapEmbeddingModel({
        model,
        middleware: {
            specificationVersion: 'v4',
            async wrapEmbed({ doEmbed, params }) {
                const result = await doEmbed();
                const body = result.response?.body;
                if (
                    !body ||
                    typeof body !== 'object' ||
                    !('data' in body) ||
                    !Array.isArray(body.data) ||
                    body.data.length !== params.values.length
                )
                    invalid('Embedding response does not match the requested batch');
                const ordered: number[][] = [];
                for (const [position, row] of body.data.entries()) {
                    const index: unknown = row?.index;
                    if (
                        typeof index !== 'number' ||
                        !Number.isInteger(index) ||
                        index < 0 ||
                        index >= params.values.length ||
                        ordered[index] !== undefined
                    )
                        invalid('Embedding response requires unique input indexes');
                    ordered[index] = result.embeddings[position]!;
                }
                return { ...result, embeddings: ordered };
            },
        },
    });
}

/** SDK retries are disabled: the host owns policy and ambiguous billed failures. */
export function createSdkOperations(models: OperationModels, run: Run): ModelOperations {
    const operations: ModelOperations = {};
    if (models.decision || models.emulatedDecision)
        operations.decision = (request) =>
            run(request.signal, async (signal) => {
                const mode = request.mode ?? 'native';
                let model: Exclude<Experimental_DecisionModel, string>;
                if (mode === 'emulated') {
                    const language = models.emulatedDecision?.(request.model);
                    if (
                        !language ||
                        typeof language === 'string' ||
                        language.specificationVersion !== 'v4'
                    )
                        throw new AiError(AiErrorCode.UNSUPPORTED_OPERATION);
                    model = new Experimental_DecisionLanguageModel({ model: language });
                } else if (mode === 'native' && models.decision) model = models.decision(request);
                else throw new AiError(AiErrorCode.UNSUPPORTED_OPERATION);
                const settings =
                    mode === 'emulated' ? models.emulatedDecisionOptions?.(request) : undefined;
                const result = await decide({
                    model,
                    state: request.state,
                    questions: request.questions,
                    reasoning: settings?.reasoning,
                    providerOptions: settings?.providerOptions ?? request.providerOptions,
                    abortSignal: signal,
                    maxRetries: 0,
                    telemetry: { isEnabled: false },
                });
                return {
                    requestedModel: request.model,
                    servedModel: servedModel([result.response]),
                    mode,
                    answers: result.answers,
                    providerMetadata: toJsonObjectRecord(result.providerMetadata),
                    usage: {
                        inputTokens: tokenCount(result.usage.inputTokens),
                        outputTokens: tokenCount(result.usage.outputTokens),
                    },
                    warnings: [
                        ...warnings(result.warnings),
                        ...(mode === 'emulated' ? [{ code: 'EMULATED_DECISION' }] : []),
                    ],
                };
            });
    if (models.embedding)
        operations.embedding = (request) =>
            run(request.signal, async (signal) => {
                requireInput(
                    request.values.length > 0 && request.values.length <= 2048,
                    'Embedding batch must contain 1 to 2048 values'
                );
                const providerOptions =
                    models.embeddingOptions?.(request) ?? request.providerOptions;
                const result = await embedMany({
                    model: models.embedding!(request.model),
                    values: request.values,
                    dimensions: request.dimensions,
                    providerOptions,
                    maxParallelCalls: 1,
                    abortSignal: signal,
                    maxRetries: 0,
                    telemetry: { isEnabled: false },
                });
                const dimensions = result.embeddings[0]?.length ?? 0;
                if (
                    !dimensions ||
                    (request.dimensions !== undefined && request.dimensions !== dimensions) ||
                    result.embeddings.some(
                        (vector) =>
                            vector.length !== dimensions ||
                            vector.some((value) => !Number.isFinite(value))
                    )
                )
                    invalid('Embedding count, dimensions or values do not match the request');
                return {
                    requestedModel: request.model,
                    servedModel: servedModel(result.responses ?? []),
                    vectors: result.embeddings,
                    dimensions,
                    encoding: { purpose: request.purpose, providerOptions },
                    usage: { inputTokens: tokenCount(result.usage.tokens) },
                    warnings: warnings(result.warnings),
                };
            });
    if (models.rerank)
        operations.rerank = (request) =>
            run(request.signal, async (signal) => {
                const ids = new Set(request.documents.map((document) => document.id));
                requireInput(
                    request.documents.length > 0 &&
                        request.documents.length <= 2048 &&
                        ids.size === request.documents.length &&
                        !ids.has(''),
                    'Rerank requires 1 to 2048 uniquely identified documents'
                );
                requireInput(
                    request.topN === undefined ||
                        (Number.isInteger(request.topN) &&
                            request.topN > 0 &&
                            request.topN <= request.documents.length),
                    'Invalid rerank topN'
                );
                const result = await rerank({
                    model: models.rerank!(request.model),
                    query: request.query,
                    documents: request.documents.map((document) => document.text),
                    topN: request.topN,
                    providerOptions: request.providerOptions,
                    abortSignal: signal,
                    maxRetries: 0,
                    telemetry: { isEnabled: false },
                });
                const indexes = new Set<number>();
                if (
                    !result.ranking.length ||
                    result.ranking.length > (request.topN ?? request.documents.length)
                )
                    invalid('Unexpected rerank result count');
                const ranking = result.ranking.map(({ originalIndex: index, score }) => {
                    const document = request.documents[index]!;
                    if (indexes.has(index) || !Number.isFinite(score))
                        invalid('Invalid rerank index or score');
                    indexes.add(index);
                    return { id: document.id, index, score };
                });
                return {
                    requestedModel: request.model,
                    servedModel: servedModel([result.response]),
                    ranking,
                    scoreKind: 'relevance',
                    usage: {},
                    warnings: [],
                };
            });
    if (models.image)
        operations.image = (request) =>
            run(request.signal, async (signal) => {
                const count = request.count ?? 1;
                requireInput(
                    Number.isInteger(count) && count > 0 && count <= 4,
                    'Image count must be between 1 and 4'
                );
                requireInput(
                    !request.mask || Boolean(request.images?.length),
                    'An image mask requires an input image'
                );
                const result = await generateImage({
                    model: models.image!(request.model),
                    prompt: request.images?.length
                        ? { text: request.prompt, images: request.images, mask: request.mask }
                        : request.prompt,
                    n: count,
                    size: request.size,
                    aspectRatio: request.aspectRatio,
                    seed: request.seed,
                    providerOptions: request.providerOptions,
                    abortSignal: signal,
                    maxRetries: 0,
                });
                if (
                    result.images.length !== count ||
                    result.images.some(
                        (image) =>
                            !image.mediaType.startsWith('image/') || !image.uint8Array.byteLength
                    )
                )
                    invalid('Image count or content does not match the request');
                return {
                    requestedModel: request.model,
                    images: result.images.map((image) => ({
                        id: crypto.randomUUID(),
                        mediaType: image.mediaType,
                        data: image.uint8Array,
                        providerOptions: toJsonObjectRecord(image.providerMetadata),
                    })),
                    usage: {
                        inputTokens: tokenCount(result.usage.inputTokens),
                        outputTokens: tokenCount(result.usage.outputTokens),
                        images: result.images.length,
                    },
                    warnings: warnings(result.warnings),
                };
            });
    return Object.freeze(operations);
}
