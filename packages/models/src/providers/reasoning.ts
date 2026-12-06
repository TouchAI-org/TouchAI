import { anthropicModelCapabilities } from '@ai-sdk/anthropic';
import { googleModelCapabilities } from '@ai-sdk/google';
import { getGoogleLanguageModelEntry } from '@ai-sdk/google/internal';
import { openaiModelCapabilities } from '@ai-sdk/openai';

import { AiError, AiErrorCode } from '../contracts/errors';
import type { AiRequestOptions, JsonObject } from '../contracts/message';
import type { ProviderDriver, ProviderReasoningConfig } from '../contracts/model';
import type { ReasoningProtocol } from '../contracts/reasoning';
import { DEFAULT_REASONING_LEVEL } from '../contracts/reasoning';

/** SDK owns official effort mapping; explicit gateway formats and token budgets stay local. */
export function officialReasoning(input: {
    driver: ProviderDriver;
    baseURL: string;
    config: ProviderReasoningConfig | undefined;
    format: ReasoningProtocol | undefined;
    request: AiRequestOptions;
}) {
    const { driver, baseURL, config, format, request } = input;
    if ((config?.mode && config.mode !== 'auto') || request.supportsReasoning === false)
        return undefined;
    const level = request.reasoningLevel ?? DEFAULT_REASONING_LEVEL;
    let providerOptions: Record<string, JsonObject> | undefined;
    if (
        driver === 'openai' &&
        baseURL === 'https://api.openai.com/v1' &&
        (format === 'openai' || format === 'openai-responses')
    ) {
        const catalog = openaiModelCapabilities(request.model);
        const capability = (
            format === 'openai' ? catalog?.endpoints.chat : catalog?.endpoints.responses
        )?.capabilities.reasoning;
        if (capability?.support !== true) return undefined;
        if (format === 'openai-responses')
            providerOptions = {
                openai: {
                    store: false,
                    reasoningSummary: 'auto',
                    include: ['reasoning.encrypted_content'],
                },
            };
    } else if (
        driver === 'anthropic' &&
        baseURL === 'https://api.anthropic.com/v1' &&
        format === 'anthropic-messages'
    ) {
        const capability = anthropicModelCapabilities(request.model)?.endpoints.messages
            ?.capabilities.reasoning;
        if (!capability?.adaptive) return undefined;
    } else if (
        driver === 'google' &&
        baseURL === 'https://generativelanguage.googleapis.com/v1beta' &&
        format === 'google-generative'
    ) {
        if (!googleModelCapabilities(request.model)) return undefined;
        // The public catalog omits level-vs-budget encoding. This exported SDK entry
        // keeps it upstream-owned without replacing TouchAI's explicit token budgets.
        if (
            getGoogleLanguageModelEntry(request.model).requestConfig.language.thinkingFormat !==
            'level'
        )
            return undefined;
        providerOptions = { google: { thinkingConfig: { includeThoughts: level !== 'off' } } };
    } else return undefined;
    if (level === 'ultra') throw new AiError(AiErrorCode.UNSUPPORTED_INPUT);
    return { reasoning: level === 'off' ? ('none' as const) : level, providerOptions };
}
