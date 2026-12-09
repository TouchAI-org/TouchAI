import type { ModelReference } from '../src/modules/models/display';
import { previewModels } from '../tests/visual/fixtures/search-view/modelCatalog';

export type { ModelOption, ModelReference } from '../src/modules/models/display';

// The browser has no database. Keep the real model-selection UI and replace only
// the read API with a deterministic catalog shared by the preview pickers.
export async function getActiveModel() {
    return previewModels.find((model) => model.is_default === 1) ?? null;
}

export async function listModelOptions(options: { providerId?: number } = {}) {
    return previewModels.filter(
        (model) => options.providerId === undefined || model.provider_id === options.providerId
    );
}

export async function findModelOption(reference: ModelReference) {
    return (
        previewModels.find(
            (model) =>
                model.model_id === reference.modelId && model.provider_id === reference.providerId
        ) ?? null
    );
}
