import { expandModelIdCandidates } from '@touchai/models/catalog';
import {
    type AiProvider,
    DEFAULT_REASONING_LEVEL,
    type ProviderReasoningInput,
    type SelectableReasoningLevel,
} from '@touchai/models/contracts';

const modelDefaults = new Map<string, SelectableReasoningLevel>([
    ['claude-opus-5-5', 'medium'],
    ['claude-sonnet-5-5', 'high'],
    ['claude-haiku-5-5', 'medium'],
    ['claude-fable-5-2', 'medium'],
    ['claude-fable-5-1', 'medium'],
    ['claude-fable-5', 'medium'],
    ['claude-opus-5', 'high'],
    ['claude-sonnet-5', 'high'],
    ['claude-opus-4-8', 'high'],
    ['claude-opus-4-7', 'xhigh'],
    ['claude-opus-4-6', 'high'],
    ['claude-sonnet-4-6', 'high'],
    ['claude-opus-4-5', 'high'],
    ['gpt-6.3-astra', 'low'],
    ['gpt-6.2-astra', 'low'],
    ['gpt-6.2-sol', 'low'],
    ['gpt-6.1-sol', 'low'],
    ['gpt-6.1-terra', 'low'],
    ['gpt-6-astra', 'medium'],
    ['gpt-6-sol', 'medium'],
    ['gpt-6-luna', 'medium'],
    ['gpt-5.6-sol', 'low'],
    ['gpt-5.6-terra', 'medium'],
    ['gpt-5.6-luna', 'medium'],
    ['gpt-5.5', 'medium'],
]);

export function getModelReasoning(provider: AiProvider, input: ProviderReasoningInput) {
    const levels = provider.getReasoningLevels?.(input) ?? [];
    if (!levels.length) return { levels, defaultLevel: undefined };

    for (const { candidate } of expandModelIdCandidates(input.model)) {
        const id = candidate.startsWith('claude-') ? candidate.replace('.', '-') : candidate;
        const preferred = modelDefaults.get(id);
        if (preferred && levels.includes(preferred)) return { levels, defaultLevel: preferred };
    }
    const defaultLevel = levels.includes(DEFAULT_REASONING_LEVEL)
        ? DEFAULT_REASONING_LEVEL
        : levels[levels.length - 1];
    return { levels, defaultLevel };
}
