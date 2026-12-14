import { getMagpieApiTargets } from '../catalog/urls';
import type { ModelInfo } from '../contracts/model';
import type { ModelOperation } from '../contracts/operations';
import { OpenAIProviderAdapter } from './openai';

const kindOperations = new Map<string, ModelOperation>([
    ['chat', 'language'],
    ['image', 'image'],
    ['embedding', 'embedding'],
    ['rerank', 'rerank'],
    ['decision', 'decision'],
]);

export class MagpieProviderAdapter extends OpenAIProviderAdapter {
    override getApiTargets() {
        return getMagpieApiTargets(this.normalizedBaseUrl, this.getEffectiveReasoningFormat());
    }

    protected override normalizeDiscoveredModel(model: {
        id: string;
        [key: string]: unknown;
    }): ModelInfo {
        const normalized = super.normalizeDiscoveredModel(model);
        if (normalized.capabilities?.operations !== undefined) return normalized;
        const operation =
            model.kind === undefined
                ? 'language'
                : typeof model.kind === 'string'
                  ? kindOperations.get(model.kind)
                  : undefined;
        if (operation === undefined) return normalized;
        return {
            ...normalized,
            capabilities: {
                ...normalized.capabilities,
                operations: { [operation]: {} },
            },
        };
    }
}
