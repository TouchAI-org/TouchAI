import { createCohere } from '@ai-sdk/cohere';

import { z } from '../encoding/json';
import { AiSdkProviderBase } from './base';

export class CohereProviderAdapter extends AiSdkProviderBase {
    readonly name = 'Cohere';
    readonly driver = 'cohere' as const;
    protected override supportsLanguage = false;

    private sdkProvider = createCohere({
        apiKey: this.apiKey || '',
        baseURL: this.getApiTargets().sdkBaseUrl,
        headers: this.getCustomHeaders(),
        fetch: this.fetch,
    });

    protected override getOperationModels() {
        return { rerank: (id: string) => this.sdkProvider.rerankingModel(id) };
    }

    protected getDiscoveryHeaders() {
        return { Authorization: `Bearer ${this.apiKey ?? ''}`, ...this.getCustomHeaders() };
    }

    protected parseModelList(payload: unknown) {
        const { models } = z
            .object({
                models: z.array(z.object({ name: z.string(), endpoints: z.array(z.string()) })),
            })
            .parse(payload);
        return models
            .filter(({ endpoints }) => endpoints.includes('rerank'))
            .map(({ name }) => ({ id: name, name, capabilities: { operations: { rerank: {} } } }));
    }
}
