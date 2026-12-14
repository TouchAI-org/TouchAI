// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3

import { createGoogleGenerativeAI } from '@ai-sdk/google';

import { toModelInfo } from '../catalog/modelList';
import { AiError, AiErrorCode } from '../contracts/errors';
import type { ModelEmbeddingRequest, ModelOperationCapabilities } from '../contracts/operations';
import type { ReasoningProtocol } from '../contracts/reasoning';
import { z } from '../encoding/json';
import { AiSdkProviderBase } from './base';

const googleModelsSchema = z.object({
    models: z.array(
        z
            .object({
                name: z.string(),
                displayName: z.string().nullable().optional(),
                supportedGenerationMethods: z.array(z.string()).nullable().optional(),
            })
            .loose()
    ),
});

/**
 * Gemini 官方适配器。
 */
export class GoogleProviderAdapter extends AiSdkProviderBase {
    readonly name = 'Google';
    readonly driver = 'google' as const;

    private sdkProvider = createGoogleGenerativeAI({
        apiKey: this.apiKey,
        baseURL: this.getApiTargets().sdkBaseUrl || undefined,
        headers: this.getCustomHeaders(),
        fetch: this.fetch,
    });

    protected createLanguageModel(modelId: string) {
        return this.sdkProvider.chat(modelId);
    }

    protected override getOperationModels() {
        return {
            embedding: (id: string) => this.sdkProvider.embeddingModel(id),
            image: (id: string) => this.sdkProvider.imageModel(id),
            embeddingOptions: (request: ModelEmbeddingRequest) => ({
                ...request.providerOptions,
                google: {
                    ...request.providerOptions?.google,
                    ...(request.purpose
                        ? {
                              taskType:
                                  request.purpose === 'query'
                                      ? 'RETRIEVAL_QUERY'
                                      : 'RETRIEVAL_DOCUMENT',
                          }
                        : {}),
                },
            }),
        };
    }

    protected getDiscoveryHeaders(): Record<string, string> {
        return {
            ...(this.apiKey
                ? {
                      'x-goog-api-key': this.apiKey,
                  }
                : {}),
            ...this.getCustomHeaders(),
        };
    }

    protected parseModelList(payload: unknown) {
        const parsed = googleModelsSchema.parse(payload);

        return parsed.models.map((model) => {
            const normalizedId = model.name.replace(/^models\//, '');
            const info = toModelInfo(model, { id: normalizedId, name: model.displayName });
            if (info.capabilities?.operations !== undefined) return info;
            const methods =
                model.supportedGenerationMethods?.map((method) => method.toLowerCase()) ?? [];
            const operations: ModelOperationCapabilities = {};
            if (
                methods.some((method) =>
                    ['generatecontent', 'streamgeneratecontent'].includes(method)
                )
            )
                operations.language = {};
            if (
                methods.some((method) =>
                    ['embedcontent', 'batchembedcontents', 'embedtext'].includes(method)
                )
            )
                operations.embedding = {};
            // predict is also used by non-image models; it is not an image capability claim.
            return methods.length
                ? { ...info, capabilities: { ...info.capabilities, operations } }
                : info;
        });
    }

    protected classifyApiCallError(_statusCode: number | undefined, data: unknown): AiError | null {
        if (data == null || typeof data !== 'object') return null;
        const record = data as Record<string, unknown>;
        const error =
            record.error != null && typeof record.error === 'object'
                ? (record.error as Record<string, unknown>)
                : null;
        if (!error) return null;

        // Google 原生格式: { error: { code, message, status } }
        const status = typeof error.status === 'string' ? error.status : undefined;
        const message = typeof error.message === 'string' ? error.message : undefined;
        if (status === 'RESOURCE_EXHAUSTED') {
            return new AiError(AiErrorCode.RATE_LIMIT, undefined, message);
        }
        if (status === 'PERMISSION_DENIED') {
            return new AiError(AiErrorCode.UNAUTHORIZED, undefined, message);
        }

        return null;
    }

    protected override getReasoningProtocol(): ReasoningProtocol {
        return 'google-generative';
    }
}
