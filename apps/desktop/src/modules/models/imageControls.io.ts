import { imageControls } from '@touchai/models/catalog';

import type { ModelWithProvider } from '@/database/types';

import { readUpstreamModelOperations } from './metadata/upstreamOperations';
import { composerOperation, type ModelTypeSource } from './modelTypes';
import { resolveProviderAdapter } from './providerIdentity';

export async function composerImageControls(model: ModelWithProvider & ModelTypeSource) {
    if (composerOperation(model) !== 'image') return undefined;
    const magpie =
        resolveProviderAdapter({
            name: model.provider_name,
            driver: model.provider_driver,
            is_builtin: model.provider_is_builtin ?? 0,
        }) === 'magpie' ||
        (model.provider_is_builtin === 1 && model.provider_name === 'Magpie');
    const official =
        model.provider_driver === 'openai' &&
        /^https:\/\/api\.openai\.com(?:\/v1)?\/?$/.test(model.api_endpoint);
    const catalogId = magpie
        ? model.model_id.slice(model.model_id.indexOf('/') + 1)
        : model.model_id;
    const catalog =
        official || magpie
            ? (await import('@touchai/models/providers/openai')).openAIImageCapabilities(catalogId)
            : undefined;
    return imageControls(
        catalogId,
        readUpstreamModelOperations(model.upstream_metadata)?.image,
        catalog
    );
}
