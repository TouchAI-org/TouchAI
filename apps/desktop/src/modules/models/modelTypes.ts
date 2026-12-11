import { isLanguageProviderDriver } from '@touchai/models/catalog';
import type { ModelCatalogType, ModelOperation } from '@touchai/models/contracts';

import { readUpstreamModelOperations } from './metadata/upstreamOperations';
import { supportsPurpose } from './purposes';

export const modelTypes = ['chat', 'image', 'embedding', 'rerank'] as const;
export type ModelType = (typeof modelTypes)[number];

export interface ModelTypeSource {
    upstream_metadata?: string | null;
    catalogType?: ModelCatalogType;
}

const typeOperations: Record<ModelType, ModelOperation> = {
    chat: 'language',
    image: 'image',
    embedding: 'embedding',
    rerank: 'rerank',
};
const catalogTypes: Partial<Record<ModelCatalogType, ModelType>> = {
    chat: 'chat',
    image: 'image',
    embedding: 'embedding',
    reranking: 'rerank',
};

export function getModelTypes(model: ModelTypeSource): ModelType[] {
    const operations = readUpstreamModelOperations(model.upstream_metadata ?? null);
    if (operations !== undefined) {
        return modelTypes.filter((type) => operations[typeOperations[type]] !== undefined);
    }
    const type = model.catalogType ? catalogTypes[model.catalogType] : undefined;
    return type ? [type] : [];
}

export function composerOperation(
    model: ModelTypeSource & { provider_driver: unknown }
): 'language' | 'image' | null {
    if (!isLanguageProviderDriver(model.provider_driver)) return null;
    const operations = readUpstreamModelOperations(model.upstream_metadata ?? null);
    if (operations !== undefined) {
        if (operations.language) return 'language';
        const image = operations.image;
        return image &&
            (!image.imageModes || image.imageModes.includes('generate')) &&
            supportsPurpose(model.provider_driver, 'image')
            ? 'image'
            : null;
    }
    if (model.catalogType === 'image') {
        return supportsPurpose(model.provider_driver, 'image') ? 'image' : null;
    }
    return model.catalogType === undefined || model.catalogType === 'chat' ? 'language' : null;
}
