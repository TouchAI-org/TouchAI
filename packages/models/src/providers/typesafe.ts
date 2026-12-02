import { createTypeSafeAi } from '@ai-sdk/typesafe-ai';

import { AiError, AiErrorCode } from '../contracts/errors';
import type { ModelDecisionRequest } from '../contracts/operations';
import { z } from '../encoding/json';
import { AiSdkProviderBase } from './base';

/** Decision-only connection; it deliberately exposes no language operation. */
export class TypeSafeProviderAdapter extends AiSdkProviderBase {
    readonly name = 'TypeSafe AI';
    readonly driver = 'typesafe' as const;
    protected override supportsLanguage = false;

    private sdkProvider = createTypeSafeAi({
        apiKey: this.apiKey || '',
        baseURL: this.getApiTargets().sdkBaseUrl,
        headers: this.getCustomHeaders(),
        fetch: this.fetch,
    });

    protected override getOperationModels() {
        return {
            decision: (request: ModelDecisionRequest) => {
                // SDK 7 declares Box for the entire provider, including this older release.
                if (
                    request.model === 'jev-1.13.0' &&
                    Object.values(request.questions).some((question) => question.type === 'box')
                )
                    throw new AiError(AiErrorCode.UNSUPPORTED_OPERATION, {
                        model: request.model,
                        questionType: 'box',
                    });
                return this.sdkProvider.decisionModel(request.model);
            },
        };
    }

    protected getDiscoveryHeaders() {
        return { Authorization: `Bearer ${this.apiKey ?? ''}`, ...this.getCustomHeaders() };
    }

    protected parseModelList(payload: unknown) {
        const { models } = z
            .object({ models: z.array(z.object({ name: z.string() })) })
            .parse(payload);
        return models.map(({ name }) => ({
            id: name,
            name,
            capabilities: { operations: { decision: {} } },
        }));
    }
}
