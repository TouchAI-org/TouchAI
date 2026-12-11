import { createCohere } from '@ai-sdk/cohere';

import { AiError, AiErrorCode } from '../contracts/errors';
import type { ModelInfo, ModelListOptions } from '../contracts/model';
import type { ModelOperationCapabilities } from '../contracts/operations';
import { z } from '../encoding/json';
import { AiSdkProviderBase } from './base';

const discoveryPageSchema = z.object({
    models: z
        .array(z.object({ name: z.string(), endpoints: z.array(z.string()) }))
        .transform((models) =>
            models.map(({ name, endpoints }) => {
                const operations: ModelOperationCapabilities = {};
                if (endpoints.includes('rerank')) operations.rerank = {};
                if (endpoints.includes('embed')) operations.embedding = {};
                if (endpoints.some((endpoint) => endpoint === 'chat' || endpoint === 'generate'))
                    operations.language = {};
                return { id: name, name, capabilities: { operations } };
            })
        ),
    next_page_token: z.string().nullish(),
});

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

    override async listModels(options: ModelListOptions = {}): Promise<ModelInfo[]> {
        const { operations } = options;
        return this.runOperation(undefined, async (signal) => {
            const url = new URL(this.getApiTargets().discoveryTarget);
            url.searchParams.delete('endpoint');
            const models: ModelInfo[] = [];
            const tokens = new Set<string>();
            while (true) {
                signal.throwIfAborted();
                const response = await this.fetch(url, {
                    signal,
                    method: 'GET',
                    headers: this.getDiscoveryHeaders(),
                });
                const page = discoveryPageSchema.parse(await this.readJsonResponse(response));
                models.push(...page.models);
                const token = page.next_page_token;
                if (!token)
                    return operations === undefined
                        ? models
                        : models.filter((model) =>
                              operations.some(
                                  (operation) =>
                                      model.capabilities?.operations?.[operation] !== undefined
                              )
                          );
                if (tokens.has(token))
                    throw new AiError(
                        AiErrorCode.INVALID_RESPONSE,
                        undefined,
                        'Repeated model discovery page token'
                    );
                tokens.add(token);
                url.searchParams.set('page_token', token);
            }
        });
    }

    protected parseModelList(payload: unknown) {
        return discoveryPageSchema.parse(payload).models;
    }
}
