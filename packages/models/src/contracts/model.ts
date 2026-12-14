// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3

export type LanguageProviderDriver =
    | 'openai'
    | 'openai-compatible'
    | 'anthropic'
    | 'anthropic-compatible'
    | 'google'
    | 'deepseek'
    | 'xai'
    | 'moonshot'
    | 'alibaba'
    | 'minimax'
    | 'zhipu'
    | 'mimo';

export type ProviderDriver = LanguageProviderDriver | 'typesafe' | 'cohere';

export interface ModelModalities {
    input: string[];
    output: string[];
}

export const MODEL_SPEED_MODES = ['standard', 'fast'] as const;
export type ModelSpeedMode = (typeof MODEL_SPEED_MODES)[number];

export function isModelSpeedMode(value: unknown): value is ModelSpeedMode {
    return typeof value === 'string' && MODEL_SPEED_MODES.includes(value as ModelSpeedMode);
}

export function normalizeModelSpeedModes(value: unknown): ModelSpeedMode[] {
    if (typeof value === 'string') {
        try {
            return normalizeModelSpeedModes(JSON.parse(value));
        } catch {
            return [];
        }
    }
    if (!Array.isArray(value)) return [];
    const modes = new Set(value.filter(isModelSpeedMode));
    if (modes.has('fast')) modes.add('standard');
    return MODEL_SPEED_MODES.filter((mode) => modes.has(mode));
}

import type { AiError } from './errors';
import type { AiRequestOptions, AiResponse, AiStreamChunk } from './message';
import type { MediaTransportMode } from './message';
import type { ModelOperation, ModelOperationCapabilities, ModelOperations } from './operations';
import type {
    ReasoningMode,
    ReasoningOption,
    ReasoningProtocol,
    SelectableReasoningLevel,
} from './reasoning';

export interface ProviderReasoningInput {
    model: string;
    supportsReasoning?: boolean;
    reasoningOptions?: ReasoningOption[];
    hasTools?: boolean;
}

export interface ProviderSpeedInput {
    model: string;
    speedModes?: ModelSpeedMode[];
}

/**
 * 上游 `/models` 自己声明的模型能力，领域形状。
 *
 * 列名与 JSON 序列化只发生在持久化边界（`infrastructure/modelMetadata`），
 * provider 与 adapter 不感知模型表结构。
 */
export interface ModelCapabilities {
    /** Missing operations are unknown, not inferred from a model name or modality. */
    operations?: ModelOperationCapabilities;
    contextLimit?: number;
    outputLimit?: number;
    modalities?: ModelModalities;
    /** 上游声明支持附件；声明了文件类输入模态时同样算支持。 */
    attachment?: boolean;
    speedModes?: ModelSpeedMode[];
    reasoning?: boolean;
    reasoningOptions?: ReasoningOption[];
    toolCall?: boolean;
}

export interface ModelInfo {
    id: string;
    name: string;
    /** Catalog classification only, not an exhaustive or verified endpoint capability. */
    catalogType?: ModelCatalogType;
    /** Upstream declarations or official SDK catalog metadata; unknown fields stay absent. */
    capabilities?: ModelCapabilities;
}

export const modelCatalogTypes = [
    'chat',
    'embedding',
    'image',
    'reranking',
    'video',
    'transcription',
    'speech',
    'realtime',
] as const;
export type ModelCatalogType = (typeof modelCatalogTypes)[number];

export interface ModelListOptions {
    operations?: readonly ModelOperation[];
}

export interface ProviderReasoningConfig {
    /** 显式指定编码格式；缺省时由 driver 推断。 */
    format?: ReasoningProtocol;
    /** 模型未声明 reasoning 能力时的 fallback 行为，默认 auto。 */
    mode?: ReasoningMode;
}

export interface ProviderConfigJson {
    headers?: Record<string, string>;
    queryParams?: Record<string, string>;
    reasoning?: ProviderReasoningConfig;
}

export interface ProviderApiTargets {
    normalizedBaseUrl: string;
    sdkBaseUrl: string;
    generationTarget: string;
    discoveryTarget: string;
}

export type ProviderAttachmentFileRefStrategy = 'none' | 'openai-file-id' | 'url';

export interface ProviderAttachmentCapabilities {
    supportsImageInput: boolean;
    supportsDocumentInput: boolean;
    supportsExternalUrl: boolean;
    supportsProviderFileRef: boolean;
    supportsMediaInToolResults: boolean;
    prefersFileRefForPdf: boolean;
    maxInlineRequestBytes: number;
    fileRefStrategy: ProviderAttachmentFileRefStrategy;
    remoteRefTransportMode: Extract<MediaTransportMode, 'provider-file-ref'>;
}

/**
 * 不同模型服务商适配器需要实现的统一接口。
 */
export interface AiProvider {
    readonly name: string;
    readonly driver: ProviderDriver;
    readonly operations?: Readonly<ModelOperations>;
    request(options: AiRequestOptions): Promise<AiResponse>;
    stream(options: AiRequestOptions): AsyncGenerator<AiStreamChunk, void, unknown>;
    testConnection(): Promise<boolean>;
    listModels(options?: ModelListOptions): Promise<ModelInfo[]>;
    getApiTargets(): ProviderApiTargets;
    dispose(): void;
    getReasoningLevels?(options: ProviderReasoningInput): SelectableReasoningLevel[];
    getSpeedModes?(options: ProviderSpeedInput): ModelSpeedMode[];
    classifyError?(error: unknown): AiError | null;
}

export interface AiProviderConfig {
    apiEndpoint: string;
    apiKey?: string;
    config?: ProviderConfigJson | null;
}
