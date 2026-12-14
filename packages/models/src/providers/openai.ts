// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3

import {
    createOpenAI,
    type OpenAIChatLanguageModelOptions,
    openaiModelCapabilities,
} from '@ai-sdk/openai';

import { toModelInfo } from '../catalog/modelList';
import type { AiRequestOptions } from '../contracts/message';
import {
    type ModelInfo,
    type ModelSpeedMode,
    normalizeModelSpeedModes,
    type ProviderReasoningInput,
    type ProviderSpeedInput,
} from '../contracts/model';
import type { ModelDecisionRequest, ModelOperationCapabilities } from '../contracts/operations';
import {
    deriveReasoningLevelMap,
    type ReasoningLevelMap,
    type ReasoningProtocol,
    type SelectableReasoningLevel,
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

// Chat has a closed SDK enum; Responses and compatible transports accept arbitrary efforts.
const chatReasoningEfforts = new Set<string>([
    'none',
    'minimal',
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
] satisfies NonNullable<OpenAIChatLanguageModelOptions['reasoningEffort']>[]);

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
        const speedModes = this.getSpeedModes({
            model: model.id,
            speedModes: info.capabilities?.speedModes,
        });
        return {
            ...info,
            capabilities: {
                ...info.capabilities,
                operations,
                ...(language ? { speedModes } : {}),
            },
        };
    }

    getSpeedModes(options: ProviderSpeedInput): ModelSpeedMode[] {
        if (this.getApiTargets().sdkBaseUrl === 'https://api.openai.com/v1') {
            const catalog = openaiModelCapabilities(options.model);
            const endpoint =
                this.getEffectiveFormat() === 'openai-responses' ? 'responses' : 'chat';
            const priority = catalog?.endpoints[endpoint]?.capabilities.serviceTiers.priority;
            if (priority !== undefined) return priority ? ['standard', 'fast'] : ['standard'];
        }
        const declared = normalizeModelSpeedModes(options.speedModes);
        return declared.length > 0 ? declared : ['standard'];
    }

    protected override getStreamSpeedProviderOptions(options: AiRequestOptions) {
        if (
            !this.getSpeedModes({ model: options.model, speedModes: options.speedModes }).includes(
                'fast'
            )
        )
            return undefined;
        return {
            openai: { serviceTier: options.speedMode === 'fast' ? 'priority' : 'default' },
        };
    }

    protected override getReasoningProtocol(): ReasoningProtocol {
        return 'openai-responses';
    }

    protected override getFallbackReasoningLevelMap(modelId: string): ReasoningLevelMap {
        return getOpenAiReasoningLevelMap(modelId);
    }

    protected override filterReasoningLevels(
        levels: SelectableReasoningLevel[],
        options: ProviderReasoningInput
    ): SelectableReasoningLevel[] {
        const format = this.getEffectiveFormat();
        if (format !== 'openai' && format !== 'openai-responses') return levels;

        const map = options.reasoningOptions?.length
            ? deriveReasoningLevelMap(options.reasoningOptions)
            : this.getFallbackReasoningLevelMap(options.model);
        const sdkEfforts = getOpenAiSdkReasoningEfforts(options.model);
        return levels.filter((level) => {
            const effort =
                level === 'off'
                    ? format === 'openai'
                        ? map.off
                        : (map.off ?? 'none')
                    : (map[level] ?? level);
            if (sdkEfforts && typeof effort === 'string' && !sdkEfforts.has(effort)) {
                return false;
            }
            return (
                format !== 'openai' ||
                (typeof effort === 'string' && chatReasoningEfforts.has(effort))
            );
        });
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

/**
 * The official OpenAI SDK restricts efforts by exact, recognizable model ID.
 * Keep unsupported metadata entries out of the picker before the SDK drops them.
 */
function getOpenAiSdkReasoningEfforts(modelId: string): ReadonlySet<string> | undefined {
    const gptVersion = /^gpt-(\d+)(?:\.(\d+))?(?:-(.+))?$/.exec(modelId);

    if (!gptVersion) return undefined;

    const major = Number(gptVersion[1]);
    if (major < 6) return undefined;

    if (modelId === 'gpt-6-sol' || modelId === 'gpt-6-luna') {
        return new Set(['none', 'low', 'medium', 'high', 'xhigh', 'max']);
    }
    return new Set(['low', 'medium', 'high', 'xhigh', 'max']);
}
