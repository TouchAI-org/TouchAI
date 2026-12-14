// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3

import { createOpenAI, openaiModelCapabilities } from '@ai-sdk/openai';

import { toModelInfo } from '../catalog/modelList';
import type { AiRequestOptions } from '../contracts/message';
import type { ModelInfo } from '../contracts/model';
import type { ModelDecisionRequest, ModelOperationCapabilities } from '../contracts/operations';
import type {
    ReasoningLevelMap,
    ReasoningProtocol,
    SelectableReasoningLevel,
} from '../contracts/reasoning';
import { z } from '../encoding/json';
import { getOpenAiReasoningLevelMap, isOpenAiGpt6SolOrLuna } from '../encoding/reasoning';
import { AiSdkProviderBase } from './base';
import { withEmbeddingIndexes } from './operations';

export function openAIImageCapabilities(model: string) {
    const capability = openaiModelCapabilities(model)?.endpoints.image?.capabilities;
    if (!capability) return undefined;
    const sizes = capability.sizes;
    return {
        fileInput: capability.fileInput === true,
        maskInput: capability.maskInput === true,
        maxImagesPerCall: capability.maxImagesPerCall,
        sizes: Array.isArray(sizes) ? [...sizes] : undefined,
        customSizes:
            !Array.isArray(sizes) &&
            typeof sizes === 'object' &&
            sizes !== null &&
            'description' in sizes &&
            String(sizes.description).includes('custom'),
    };
}

const openAiStyleModelsSchema = z.object({
    data: z.array(
        z
            .object({
                id: z.string(),
            })
            .loose()
    ),
});

/**
 * OpenAI 官方适配器。
 *
 * 默认走 Responses API（无状态 + 回传加密 reasoning），设置
 * `reasoning.format = 'openai'` 可退回 Chat Completions。
 */
export class OpenAIProviderAdapter extends AiSdkProviderBase {
    readonly name = 'OpenAI';
    readonly driver = 'openai' as const;

    private sdkProvider = createOpenAI({
        apiKey: this.apiKey || '',
        baseURL: this.getApiTargets().sdkBaseUrl || undefined,
        headers: this.getCustomHeaders(),
        fetch: this.fetch,
    });

    protected createLanguageModel(modelId: string) {
        if (this.getEffectiveFormat() === 'openai-responses') {
            return this.sdkProvider.responses(modelId);
        }
        return this.sdkProvider.chat(modelId);
    }

    protected override getOperationModels() {
        return {
            decision: (request: ModelDecisionRequest) =>
                this.sdkProvider.decisionModel(request.model),
            embedding: (id: string) => withEmbeddingIndexes(this.sdkProvider.embeddingModel(id)),
            image: (id: string) => this.sdkProvider.imageModel(id),
        };
    }

    protected override getStreamProviderOptions(options: AiRequestOptions) {
        const providerOptions = super.getStreamProviderOptions(options);
        if (this.getEffectiveFormat() !== 'openai-responses') return providerOptions;
        return {
            ...providerOptions,
            openai: { ...providerOptions?.openai, store: false },
        };
    }

    protected getDiscoveryHeaders(): Record<string, string> {
        return {
            ...(this.apiKey
                ? {
                      Authorization: `Bearer ${this.apiKey}`,
                  }
                : {}),
            ...this.getCustomHeaders(),
        };
    }

    protected parseModelList(payload: unknown) {
        const parsed = openAiStyleModelsSchema.parse(payload);
        return parsed.data.map((model) => this.normalizeDiscoveredModel(model));
    }

    protected normalizeDiscoveredModel(model: { id: string; [key: string]: unknown }): ModelInfo {
        const info = toModelInfo(model, { id: model.id });
        if (info.capabilities?.operations !== undefined) return info;
        // Official catalog declarations do not establish support on a custom gateway.
        const catalog =
            this.getApiTargets().sdkBaseUrl === 'https://api.openai.com/v1'
                ? openaiModelCapabilities(model.id)
                : undefined;
        if (!catalog) return info;
        const { endpoints } = catalog;
        const language =
            this.getEffectiveFormat() === 'openai-responses' ? endpoints.responses : endpoints.chat;
        const operations: ModelOperationCapabilities = {};
        if (language) operations.language = {};
        if (endpoints.embedding) operations.embedding = {};
        if (endpoints.image) operations.image = {};
        if (endpoints.decision) {
            const { questionTypes } = endpoints.decision.capabilities;
            operations.decision = {
                questionTypes: (['boolean', 'choice', 'score', 'box'] as const).filter(
                    (type) => questionTypes[type] === true
                ),
            };
        }
        return { ...info, capabilities: { ...info.capabilities, operations } };
    }

    protected override getReasoningProtocol(): ReasoningProtocol {
        return 'openai-responses';
    }

    protected override getFallbackReasoningLevelMap(modelId: string): ReasoningLevelMap {
        return getOpenAiReasoningLevelMap(modelId);
    }

    /**
     * GPT-6 Sol/Luna 在 Chat Completions 下只有 `none` 支持 function calling；
     * Responses API 没有该限制。
     */
    protected override applyReasoningConstraint(
        level: SelectableReasoningLevel,
        context: { modelId: string; hasTools: boolean }
    ): SelectableReasoningLevel {
        if (
            this.getEffectiveFormat() === 'openai' &&
            context.hasTools &&
            isOpenAiGpt6SolOrLuna(context.modelId)
        ) {
            return 'off';
        }
        return level;
    }

    private getEffectiveFormat(): ReasoningProtocol {
        return this.getEffectiveReasoningFormat() ?? 'openai-responses';
    }
}
