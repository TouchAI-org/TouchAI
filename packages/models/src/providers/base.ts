// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3

import { OpenTelemetry } from '@ai-sdk/otel';
import {
    Experimental_DecisionRefusalError,
    Experimental_DecisionUnsupportedQuestionTypeError,
    experimental_streamTextLowMemory as streamTextLowMemory,
    type FinishReason,
    InvalidArgumentError,
    InvalidResponseDataError,
    JSONParseError,
    type LanguageModel,
    NoSuchModelError,
    TypeValidationError,
    UnsupportedFunctionalityError,
} from 'ai';

import { getProviderApiTargets, normalizeProviderBaseUrl } from '../catalog/urls';
import { AiError, AiErrorCode } from '../contracts/errors';
import type { ModelsHost } from '../contracts/host';
import type { AiRequestOptions, AiResponse, AiUsage, JsonObject } from '../contracts/message';
import type { ProviderDriver } from '../contracts/model';
import type {
    AiProvider,
    AiProviderConfig,
    ModelInfo,
    ModelListOptions,
    ProviderApiTargets,
    ProviderConfigJson,
    ProviderReasoningInput,
} from '../contracts/model';
import type { ModelDecisionRequest } from '../contracts/operations';
import {
    clampReasoningLevel,
    DEFAULT_REASONING_LEVEL,
    deriveReasoningLevelMap,
    type ReasoningLevelMap,
    type ReasoningProtocol,
    SELECTABLE_REASONING_LEVELS,
    type SelectableReasoningLevel,
} from '../contracts/reasoning';
import { prepareCacheOptions } from '../encoding/cache';
import { buildModelMessages, buildToolSet } from '../encoding/messages';
import {
    canEncodeReasoningOff,
    encodeReasoning,
    type ReasoningEncodingHints,
    resolveReasoning,
} from '../encoding/reasoning';
import { normalizeResponsesReasoningStream } from '../streaming/responsesStream';
import { createAiSdkStreamProcessor } from '../streaming/stream';
import { createProviderUploadState, type ProviderAttachmentRequestContext } from './attachments';
import { createSdkOperations, type OperationModels } from './operations';
import { officialReasoning } from './reasoning';
import { ensureSdkAbortSignals } from './runtime';

export { normalizeProviderBaseUrl } from '../catalog/urls';

/** Keep local tracing scoped to this call. SDK 7 otherwise consults global integrations. */
export const AI_SDK_TELEMETRY = {
    isEnabled: true,
    functionId: 'touchai.model.stream',
    recordInputs: false,
    recordOutputs: false,
} as const;

export function buildUrlWithQueryParams(
    target: string,
    queryParams: Record<string, string>
): string {
    if (Object.keys(queryParams).length === 0 || !target) {
        return target;
    }

    const url = new URL(target);
    for (const [key, value] of Object.entries(queryParams)) {
        url.searchParams.set(key, value);
    }

    return url.toString();
}

function normalizeFinishReason(reason: FinishReason | undefined): FinishReason {
    return reason ?? 'stop';
}

// ── Error classification helpers ──

interface ApiCallErrorLike {
    statusCode?: number;
    responseBody?: string;
    data?: unknown;
    message: string;
}

/**
 * 从 AI SDK 的 APICallError / RetryError 中提取结构化错误信息。
 * 使用鸭子类型检测，不依赖 AI SDK 内部类型。
 */
export function extractApiCallError(error: unknown): ApiCallErrorLike | null {
    // 解包 RetryError → lastError
    const target =
        error != null &&
        typeof error === 'object' &&
        'lastError' in error &&
        error.lastError != null &&
        typeof error.lastError === 'object'
            ? (error.lastError as Record<string, unknown>)
            : error;

    if (target == null || typeof target !== 'object') return null;

    const record = target as Record<string, unknown>;
    if ('statusCode' in record || 'responseBody' in record) {
        return {
            statusCode: typeof record.statusCode === 'number' ? record.statusCode : undefined,
            responseBody: typeof record.responseBody === 'string' ? record.responseBody : undefined,
            data: record.data,
            message:
                typeof record.message === 'string' ? record.message : String(record.message ?? ''),
        };
    }

    return null;
}

/**
 * HTTP 状态码 → AiError 通用映射。
 */
export function mapHttpStatusToAiError(
    statusCode: number | undefined,
    message: string
): AiError | null {
    const normalizedMessage = /^HTTP\s+\d{3}\b/i.test(message) ? undefined : message;

    switch (statusCode) {
        case 401:
        case 403:
            return new AiError(AiErrorCode.UNAUTHORIZED, undefined, normalizedMessage);
        case 408:
            return new AiError(AiErrorCode.TIMEOUT, undefined, normalizedMessage);
        case 429:
            return new AiError(AiErrorCode.RATE_LIMIT, undefined, normalizedMessage);
        case 502:
            return new AiError(AiErrorCode.BAD_GATEWAY, undefined, normalizedMessage);
        case 503:
            return new AiError(AiErrorCode.SERVICE_UNAVAILABLE, undefined, normalizedMessage);
        case 504:
            return new AiError(AiErrorCode.GATEWAY_TIMEOUT, undefined, normalizedMessage);
        default:
            if (statusCode && statusCode >= 500)
                return new AiError(AiErrorCode.API_ERROR, undefined, normalizedMessage);
            return null;
    }
}

/**
 * 从 API 响应的结构化 data 中提取人可读的错误消息。
 * 覆盖常见格式：
 * - OpenAI / Alibaba: `{ error: { message } }`
 * - Google: `{ error: { message } }`
 * - Anthropic: `{ error: { message } }`
 * - 顶层: `{ message }`
 */
function extractDetailMessage(data: unknown): string | null {
    if (data == null || typeof data !== 'object') return null;
    const record = data as Record<string, unknown>;

    // { error: { message: "..." } }
    if (record.error != null && typeof record.error === 'object') {
        const errorObj = record.error as Record<string, unknown>;
        if (typeof errorObj.message === 'string' && errorObj.message) {
            return errorObj.message;
        }
    }

    // { message: "..." }
    if (typeof record.message === 'string' && record.message) {
        return record.message;
    }

    return null;
}

/**
 * 当 AI SDK 的 errorSchema 解析失败导致 `data` 为空时，
 * 尝试手动从 responseBody JSON 字符串恢复结构化数据。
 */
function recoverDataFromResponseBody(apiError: ApiCallErrorLike): unknown {
    if (apiError.data != null) return apiError.data;
    if (!apiError.responseBody) return null;

    try {
        return JSON.parse(apiError.responseBody);
    } catch {
        return null;
    }
}

/**
 * 从结构化 data 中识别跨 provider 通用的错误码。
 * 覆盖常见的 OpenAI-compatible 格式，代理网关也经常返回此格式。
 * 只做错误码分类，始终保留 API 返回的原始消息。
 */
function classifyCommonErrorData(data: unknown): AiError | null {
    if (data == null || typeof data !== 'object') return null;
    const record = data as Record<string, unknown>;
    const error =
        record.error != null && typeof record.error === 'object'
            ? (record.error as Record<string, unknown>)
            : null;
    if (!error) return null;

    const code = typeof error.code === 'string' ? error.code : undefined;
    const type = typeof error.type === 'string' ? error.type : undefined;
    const message = typeof error.message === 'string' ? error.message : undefined;

    // API Key 无效
    if (code === 'invalid_api_key' || code === 'InvalidApiKey') {
        return new AiError(AiErrorCode.INVALID_API_KEY, undefined, message);
    }

    // 配额不足
    if (type === 'insufficient_quota') {
        return new AiError(AiErrorCode.RATE_LIMIT, undefined, message);
    }

    return null;
}

/**
 * Vercel AI SDK provider 适配层基类。
 *
 * 公共职责只保留在这里：base URL 规范化、Tauri fetch、headers/query params、
 * 目标 API 预览，以及统一的 listModels / testConnection / stream 包装。
 */
export abstract class AiSdkProviderBase implements AiProvider {
    readonly normalizedBaseUrl: string;
    protected readonly apiKey?: string;
    protected readonly config: ProviderConfigJson;
    protected readonly fetch: typeof fetch;
    private readonly uploadState = createProviderUploadState();
    private readonly lifetime = new AbortController();

    abstract readonly name: string;
    abstract readonly driver: ProviderDriver;

    protected getOperationModels(): OperationModels {
        return {};
    }

    protected supportsLanguage = true;

    get operations() {
        return Object.freeze({
            ...(this.supportsLanguage
                ? { language: { request: this.request.bind(this), stream: this.stream.bind(this) } }
                : {}),
            ...createSdkOperations(
                {
                    ...([
                        'openai',
                        'openai-compatible',
                        'anthropic',
                        'anthropic-compatible',
                        'google',
                    ].includes(this.driver)
                        ? {
                              emulatedDecision: (id: string) => this.createLanguageModel(id),
                              emulatedDecisionOptions: (request: ModelDecisionRequest) => {
                                  const defaults = this.resolveRequestReasoning({
                                      model: request.model,
                                      messages: [],
                                  });
                                  const providerOptions = { ...defaults.providerOptions };
                                  for (const [key, value] of Object.entries(
                                      request.providerOptions ?? {}
                                  ))
                                      providerOptions[key] = { ...providerOptions[key], ...value };
                                  return { ...defaults, providerOptions };
                              },
                          }
                        : {}),
                    ...this.getOperationModels(),
                },
                this.runOperation.bind(this)
            ),
        });
    }

    protected async runOperation<T>(
        request: AbortSignal | undefined,
        action: (signal: AbortSignal) => Promise<T>
    ): Promise<T> {
        const { signal, dispose } = this.requestLifetime(request);
        try {
            signal.throwIfAborted();
            if (!this.normalizedBaseUrl) throw new AiError(AiErrorCode.MISSING_ENDPOINT);
            const result = await action(signal);
            signal.throwIfAborted();
            return result;
        } catch (cause) {
            if (signal.aborted)
                throw new AiError(AiErrorCode.REQUEST_CANCELLED, undefined, undefined, { cause });
            if (Experimental_DecisionRefusalError.isInstance(cause))
                throw new AiError(
                    AiErrorCode.DECISION_REFUSED,
                    { questionIds: cause.questionIds },
                    undefined,
                    { cause }
                );
            if (
                Experimental_DecisionUnsupportedQuestionTypeError.isInstance(cause) ||
                UnsupportedFunctionalityError.isInstance(cause) ||
                NoSuchModelError.isInstance(cause)
            )
                throw new AiError(AiErrorCode.UNSUPPORTED_OPERATION, undefined, undefined, {
                    cause,
                });
            if (
                InvalidResponseDataError.isInstance(cause) ||
                TypeValidationError.isInstance(cause) ||
                JSONParseError.isInstance(cause)
            )
                throw new AiError(AiErrorCode.INVALID_RESPONSE, undefined, undefined, { cause });
            const apiError = extractApiCallError(cause);
            if (
                apiError?.statusCode !== undefined &&
                apiError.statusCode >= 200 &&
                apiError.statusCode < 300
            ) {
                // A captured body failed validation; its text must not imply a transport error.
                const transport =
                    apiError.responseBody === undefined ? AiError.fromError(cause) : undefined;
                if (
                    transport &&
                    [
                        AiErrorCode.NETWORK_ERROR,
                        AiErrorCode.TIMEOUT,
                        AiErrorCode.REQUEST_CANCELLED,
                    ].includes(transport.code)
                )
                    throw transport;
                throw new AiError(AiErrorCode.INVALID_RESPONSE, undefined, undefined, { cause });
            }
            if (InvalidArgumentError.isInstance(cause))
                throw new AiError(AiErrorCode.UNSUPPORTED_INPUT, undefined, undefined, { cause });
            throw this.classifyError(cause) ?? AiError.fromError(cause);
        } finally {
            dispose();
        }
    }

    constructor(
        config: AiProviderConfig,
        protected readonly host: ModelsHost
    ) {
        this.normalizedBaseUrl = normalizeProviderBaseUrl(config.apiEndpoint);
        this.apiKey = config.apiKey?.trim() || undefined;
        this.config = structuredClone(config.config ?? {});
        this.fetch = this.createProviderFetch();
    }

    async request(options: AiRequestOptions): Promise<AiResponse> {
        let content = '';
        let finishReason: string | undefined;
        let usage: AiUsage | undefined;
        let parts: AiResponse['parts'];

        for await (const chunk of this.stream(options)) {
            if (chunk.media) {
                parts ??= content ? [{ type: 'text', text: content }] : [];
                parts.push({ type: 'media', media: chunk.media });
            }
            if (chunk.content && parts) {
                const previous = parts[parts.length - 1];
                if (previous?.type === 'text') previous.text += chunk.content;
                else parts.push({ type: 'text', text: chunk.content });
            }
            content += chunk.content;
            if (chunk.done) {
                finishReason = chunk.finishReason;
                usage = chunk.usage;
            }
        }

        return {
            content,
            finishReason,
            usage,
            ...(parts ? { parts } : {}),
        };
    }

    dispose(): void {
        this.lifetime.abort(new DOMException('Connection disposed', 'AbortError'));
    }

    private requestLifetime(request?: AbortSignal) {
        ensureSdkAbortSignals();
        const controller = new AbortController();
        const lifetime = this.lifetime.signal;
        const dispose = () => {
            lifetime.removeEventListener('abort', abortLifetime);
            request?.removeEventListener('abort', abortRequest);
        };
        const abortLifetime = () => {
            controller.abort(lifetime.reason);
            dispose();
        };
        const abortRequest = () => {
            controller.abort(request?.reason);
            dispose();
        };
        if (lifetime.aborted) abortLifetime();
        else if (request?.aborted) abortRequest();
        else {
            lifetime.addEventListener('abort', abortLifetime, { once: true });
            request?.addEventListener('abort', abortRequest, { once: true });
        }
        return {
            signal: controller.signal,
            dispose: () => {
                dispose();
                controller.abort();
            },
        };
    }

    async *stream(options: AiRequestOptions) {
        const { signal, dispose } = this.requestLifetime(options.signal);
        try {
            signal.throwIfAborted();
            if (!this.supportsLanguage)
                throw new AiError(AiErrorCode.UNSUPPORTED_OPERATION, { operation: 'language' });
            if (!this.normalizedBaseUrl) throw new AiError(AiErrorCode.MISSING_ENDPOINT);
            const processor = createAiSdkStreamProcessor({
                modelId: options.model,
                diagnostics: this.host.diagnostics,
            });
            const attachmentContext: ProviderAttachmentRequestContext = {
                driver: this.driver,
                signal,
                modelId: options.model,
                apiTargets: this.getApiTargets(),
                apiKey: this.apiKey,
                customHeaders: this.getCustomHeaders(),
                fetch: this.fetch,
                host: this.host,
                uploadState: this.uploadState,
            };
            const { messages, transport } = await buildModelMessages({
                messages: options.messages,
                providerDriver: this.driver,
                modelId: options.model,
                supportsReasoning: options.supportsReasoning,
                attachmentContext,
            });
            signal.throwIfAborted();
            await options.onTransportResolved?.(transport);
            signal.throwIfAborted();
            const reasoning = this.resolveRequestReasoning(options);
            const providerOptions = this.combineStreamProviderOptions(
                reasoning.providerOptions,
                this.getStreamSpeedProviderOptions(options)
            );
            // Core owns replay and checkpoints; the SDK's default replay tee would retain
            // an unconsumed duplicate of every image-bearing stream.
            const result = streamTextLowMemory({
                model: this.createLanguageModel(options.model),
                reasoning: reasoning.reasoning,
                // Existing messages are assembled by the trusted host, including cache boundaries.
                allowSystemInMessages: true,
                ...prepareCacheOptions({
                    driver: this.driver,
                    request: options,
                    messages,
                    tools: buildToolSet(options.tools),
                    providerOptions,
                }),
                toolChoice: options.toolChoice,
                abortSignal: signal,
                include: { rawChunks: this.shouldIncludeRawChunks() },
                // 禁用 AI SDK 内部重试，由应用层 runtime 统一管理重试与 UI 反馈
                maxRetries: 0,
                telemetry: { ...AI_SDK_TELEMETRY, integrations: new OpenTelemetry() },
            });

            for await (const part of result.stream) {
                signal.throwIfAborted();
                if (part.type === 'finish') {
                    yield processor.buildFinishChunk(
                        normalizeFinishReason(part.finishReason),
                        part.totalUsage
                    );
                    return;
                }

                for (const chunk of processor.consumePart(part)) {
                    if (chunk.media && !options.acceptsMediaOutput)
                        throw new AiError(AiErrorCode.UNSUPPORTED_OUTPUT);
                    yield chunk;
                }
            }

            signal.throwIfAborted();
            yield processor.buildFinishChunk('stop', undefined);
        } catch (cause) {
            if (signal.aborted)
                throw new AiError(AiErrorCode.REQUEST_CANCELLED, undefined, undefined, { cause });
            let classified: AiError | null = null;
            try {
                classified = this.classifyError(cause);
            } catch {
                try {
                    this.host.diagnostics?.({
                        kind: 'error-classification-failed',
                        driver: this.driver,
                    });
                } catch {
                    /* Passive diagnostics cannot replace the request failure. */
                }
            }
            throw classified ?? AiError.fromError(cause);
        } finally {
            dispose();
        }
    }

    async listModels(options: ModelListOptions = {}): Promise<ModelInfo[]> {
        this.lifetime.signal.throwIfAborted();
        const { discoveryTarget } = this.getApiTargets();
        if (!discoveryTarget) {
            throw new Error('Provider base URL is empty');
        }

        const response = await this.fetch(discoveryTarget, {
            signal: this.lifetime.signal,
            method: 'GET',
            headers: this.getDiscoveryHeaders(),
        });
        const payload = await this.readJsonResponse(response);
        const models = this.parseModelList(payload);
        const { operations } = options;
        return operations === undefined
            ? models
            : models.filter((model) =>
                  operations.some(
                      (operation) => model.capabilities?.operations?.[operation] !== undefined
                  )
              );
    }

    async testConnection(): Promise<boolean> {
        try {
            await this.listModels();
            return true;
        } catch {
            return false;
        }
    }

    /**
     * 从 AI SDK 抛出的错误中提取结构化信息并分类为 AiError。
     * 子类通过 override classifyApiCallError 处理 provider 特有的错误码。
     */
    classifyError(error: unknown): AiError | null {
        const apiError = extractApiCallError(error);
        if (!apiError) return null;

        // AI SDK 的 errorSchema 可能解析失败导致 data 为空，从 responseBody 恢复
        const effectiveData = recoverDataFromResponseBody(apiError);

        // 用结构化 data 分类 provider 特有的错误码
        const classified = this.classifyApiCallError(apiError.statusCode, effectiveData);
        if (classified) return classified;

        // 通用错误码识别
        const common = classifyCommonErrorData(effectiveData);
        if (common) return common;

        // 使用响应体中的详细消息
        const detailMessage = extractDetailMessage(effectiveData) ?? apiError.message;

        // 兜底：HTTP 状态码映射
        const mapped = mapHttpStatusToAiError(apiError.statusCode, detailMessage);
        return mapped && apiError.statusCode !== undefined
            ? new AiError(
                  mapped.code,
                  { statusCode: apiError.statusCode },
                  mapped.usesDefaultMessage ? undefined : mapped.message,
                  { cause: error }
              )
            : mapped;
    }

    /**
     * 子类 override 此方法以处理 provider 特有的错误码。
     * 返回 null 表示未识别，交给基类 HTTP 状态码映射。
     */
    protected classifyApiCallError(statusCode: number | undefined, data: unknown): AiError | null {
        void statusCode;
        void data;
        return null;
    }

    protected createProviderFetch(): typeof fetch {
        const hostFetch = this.host.fetch;
        const queryParams = this.config.queryParams ?? {};
        const normalizeResponsesReasoning = this.shouldNormalizeResponsesReasoning();

        return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
            const rawUrl =
                typeof input === 'string'
                    ? input
                    : input instanceof URL
                      ? input.toString()
                      : input.url;
            // Generated image URLs are untrusted: never append connection secrets to a CDN URL.
            const requestUrl =
                new URL(rawUrl).origin === new URL(this.normalizedBaseUrl).origin
                    ? buildUrlWithQueryParams(rawUrl, queryParams)
                    : rawUrl;
            const response = await hostFetch(requestUrl, init);
            return normalizeResponsesReasoning
                ? normalizeResponsesReasoningStream(response)
                : response;
        }) as typeof fetch;
    }

    protected async readJsonResponse(response: Response): Promise<unknown> {
        const responseText = (await response.text()).replace(/^\uFEFF/, '');

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}: ${responseText || response.statusText}`);
        }

        try {
            return responseText ? JSON.parse(responseText) : null;
        } catch {
            const contentType = response.headers.get('content-type') || 'unknown content type';
            const preview = responseText.replace(/\s+/g, ' ').trim().slice(0, 120);
            throw new Error(
                `Expected JSON response, but received ${contentType}${preview ? `: ${preview}` : ''}`
            );
        }
    }

    protected getCustomHeaders(): Record<string, string> {
        return {
            ...(this.config.headers ?? {}),
        };
    }

    private resolveRequestReasoning(request: AiRequestOptions) {
        return (
            officialReasoning({
                driver: this.driver,
                baseURL: this.getApiTargets().sdkBaseUrl,
                config: this.config.reasoning,
                format: this.getEffectiveReasoningFormat(),
                request,
            }) ?? { reasoning: undefined, providerOptions: this.getStreamProviderOptions(request) }
        );
    }

    protected getStreamSpeedProviderOptions(
        options: AiRequestOptions
    ): Record<string, JsonObject> | undefined {
        void options;
        return undefined;
    }

    private combineStreamProviderOptions(
        reasoningOptions: Record<string, JsonObject> | undefined,
        speedOptions: Record<string, JsonObject> | undefined
    ): Record<string, JsonObject> | undefined {
        if (!reasoningOptions) return speedOptions;
        if (!speedOptions) return reasoningOptions;
        const combined = { ...reasoningOptions };
        for (const [provider, values] of Object.entries(speedOptions))
            combined[provider] = { ...combined[provider], ...values };
        return combined;
    }

    /**
     * 允许 provider 在单次请求级别注入 AI SDK providerOptions。
     *
     * 请求层只传 TouchAI 统一档位与 capability；这里交给 resolver + format
     * 编码成具体供应商参数。没有 metadata 时按 provider config 的 mode 走 fallback。
     */
    protected getStreamProviderOptions(
        options: AiRequestOptions
    ): Record<string, JsonObject> | undefined {
        const input = { ...options, hasTools: (options.tools?.length ?? 0) > 0 };
        let resolution = this.resolveModelReasoning(input, options.reasoningLevel);
        if (!resolution) return undefined;

        // Revalidate on every request: a tool may have switched the model since selection.
        const levels = this.getSupportedReasoningLevels(input);
        if (levels.length > 0) {
            const map: ReasoningLevelMap = Object.fromEntries(
                SELECTABLE_REASONING_LEVELS.map((level) => [
                    level,
                    levels.includes(level) ? level : null,
                ])
            );
            resolution = this.resolveModelReasoning(
                input,
                clampReasoningLevel(map, options.reasoningLevel ?? DEFAULT_REASONING_LEVEL)
            )!;
        } else if (resolution.source !== 'off') {
            // No supported encoding: preserve protocol defaults without sending an invalid effort.
            resolution = resolveReasoning({
                format: resolution.format,
                mode: 'auto',
                modelId: input.model,
                hasTools: input.hasTools,
                map: {},
                level: 'off',
            });
        }
        const encoded = encodeReasoning(resolution, this.getReasoningEncodingHints(options));
        const providerOptions = this.remapReasoningProviderOptions(encoded.providerOptions);

        return providerOptions;
    }

    getReasoningLevels(options: ProviderReasoningInput): SelectableReasoningLevel[] {
        const levels = this.getSupportedReasoningLevels(options);
        const payloads = new Set<string>();
        const distinct = levels.filter((level) => {
            if (level === 'off') return true;
            const resolution = this.resolveModelReasoning(options, level)!;
            const payload = JSON.stringify(
                encodeReasoning(resolution, this.getReasoningEncodingHints(options))
            );
            if (payloads.has(payload)) return false;
            payloads.add(payload);
            return true;
        });
        // A toggle-only protocol cannot represent several different thinking depths.
        if (payloads.size < 2 && levels.filter((level) => level !== 'off').length > 1) return [];
        return distinct;
    }

    private getSupportedReasoningLevels(
        options: ProviderReasoningInput
    ): SelectableReasoningLevel[] {
        const levels = SELECTABLE_REASONING_LEVELS.filter((level) => {
            const resolution = this.resolveModelReasoning(options, level);
            return (
                resolution?.level === level &&
                (resolution.source === 'capability' || resolution.mode === 'passthrough') &&
                (level !== 'off' ||
                    canEncodeReasoningOff(resolution, this.getReasoningEncodingHints(options)))
            );
        });
        return this.filterReasoningLevels(levels, options);
    }

    protected filterReasoningLevels(
        levels: SelectableReasoningLevel[],
        options: ProviderReasoningInput
    ): SelectableReasoningLevel[] {
        void options;
        return levels;
    }

    private resolveModelReasoning(
        options: ProviderReasoningInput,
        level = DEFAULT_REASONING_LEVEL
    ) {
        const format = this.config.reasoning?.format ?? this.getReasoningProtocol();
        if (!format) {
            return undefined;
        }

        const mode = this.config.reasoning?.mode ?? 'auto';
        // 元数据声明不支持思考时，auto 模式不发任何 reasoning 参数（passthrough 除外）。
        if (options.supportsReasoning === false && mode !== 'passthrough') {
            return undefined;
        }
        const hasTools = options.hasTools ?? false;
        const map =
            options.reasoningOptions && options.reasoningOptions.length > 0
                ? deriveReasoningLevelMap(options.reasoningOptions)
                : this.getFallbackReasoningLevelMap(options.model);
        const requested = this.applyReasoningConstraint(level, {
            modelId: options.model,
            hasTools,
        });

        return resolveReasoning({
            level: requested,
            map,
            format,
            mode,
            modelId: options.model,
            hasTools,
        });
    }

    /**
     * 某些 SDK 的 providerOptions namespace 与协议默认 namespace 不同，例如 xAI 使用
     * `xai`、MiMo 使用 `mimo`。协议仍按语义编码，driver 只负责声明最终 namespace。
     */
    protected getReasoningProviderOptionsKey(): string | undefined {
        return undefined;
    }

    private remapReasoningProviderOptions(
        providerOptions: Record<string, JsonObject> | undefined
    ): Record<string, JsonObject> | undefined {
        const key = this.getReasoningProviderOptionsKey();
        if (!key || !providerOptions) {
            return providerOptions;
        }

        const entries = Object.entries(providerOptions);
        if (entries.length === 0) {
            return providerOptions;
        }

        const merged: JsonObject = {};
        for (const [, value] of entries) {
            Object.assign(merged, value);
        }
        return { [key]: merged };
    }

    /**
     * Provider driver 的默认编码格式；未声明时不发送 reasoning 参数。
     */
    protected getReasoningProtocol(): ReasoningProtocol | undefined {
        return undefined;
    }

    /**
     * Provider driver 的编码兼容开关。
     */
    protected getReasoningEncodingHints(
        options: ProviderReasoningInput
    ): ReasoningEncodingHints | undefined {
        void options;
        return undefined;
    }

    /**
     * metadata 缺失时的兜底档位映射（例如 OpenAI 官方硬编码模型表）。
     */
    protected getFallbackReasoningLevelMap(modelId: string): ReasoningLevelMap {
        void modelId;
        return {};
    }

    /**
     * 模型级约束，例如某些模型在 Chat Completions 带 tools 时只能关闭思考。
     */
    protected applyReasoningConstraint(
        level: SelectableReasoningLevel,
        context: { modelId: string; hasTools: boolean }
    ): SelectableReasoningLevel {
        void context;
        return level;
    }
    /**
     * 仅在需要 provider 原始 chunk 做协议修补时开启 raw chunks，避免其余 provider 产生额外流噪音。
     */
    protected shouldIncludeRawChunks(): boolean {
        return false;
    }

    /**
     * 当前生效的 reasoning 编码格式：provider config 优先，其次 driver 默认。
     */
    protected getEffectiveReasoningFormat(): ReasoningProtocol | undefined {
        return this.config.reasoning?.format ?? this.getReasoningProtocol();
    }

    /**
     * 是否把 Responses 事件流里的非标准推理事件归一化。
     *
     * 走 Responses 协议时开启：官方 API 用 `summary` 暴露思考，部分中转站改用
     * `reasoning_text`，SDK 只认前者，归一化后两者都能显示。
     */
    protected shouldNormalizeResponsesReasoning(): boolean {
        return this.getEffectiveReasoningFormat() === 'openai-responses';
    }

    protected createLanguageModel(modelId: string): LanguageModel {
        throw new AiError(AiErrorCode.UNSUPPORTED_OPERATION, { operation: 'language', modelId });
    }
    protected abstract getDiscoveryHeaders(): Record<string, string>;
    protected abstract parseModelList(payload: unknown): ModelInfo[];
    getApiTargets(): ProviderApiTargets {
        return getProviderApiTargets(
            this.driver,
            this.normalizedBaseUrl,
            this.getEffectiveReasoningFormat()
        );
    }
}
