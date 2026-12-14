import { findModelCatalogTypes } from '@database/queries/llmMetadata';
import { modelCatalogTypes } from '@touchai/models/contracts';

import type { ModelTypeSource } from '../modelTypes';
import { readUpstreamModelOperations } from './upstreamOperations';

export async function withModelCatalogTypes<Model extends { model_id: string } & ModelTypeSource>(
    models: readonly Model[]
): Promise<Array<Model & ModelTypeSource>> {
    const records = await findModelCatalogTypes(
        models
            .filter(
                (model) =>
                    readUpstreamModelOperations(model.upstream_metadata ?? null) === undefined
            )
            .map((model) => model.model_id)
    );
    const types = new Map(
        records.map(({ modelId, type }) => [
            modelId,
            modelCatalogTypes.find((known) => known === type),
        ])
    );
    return models.map((model) => {
        const catalogType = types.get(model.model_id);
        return { ...model, ...(catalogType ? { catalogType } : {}) };
    });
}
