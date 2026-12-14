import type { ModelWithProvider } from '@database/queries/models';
import {
    findDefaultModelWithProvider,
    findModelByProviderAndModelId,
    findModelsWithProvider,
} from '@database/queries/models';

import type { ModelOption, ModelReference } from './display';
import { composerImageControls } from './imageControls.io';
import { withModelCatalogTypes } from './metadata/classification.io';
import { composerOperation, type ModelTypeSource } from './modelTypes';

async function display(model: ModelWithProvider & ModelTypeSource): Promise<ModelOption> {
    const imageControls = await composerImageControls(model);
    return {
        ...(imageControls ? { imageControls } : {}),
        id: model.id,
        created_at: model.created_at,
        updated_at: model.updated_at,
        provider_id: model.provider_id,
        model_id: model.model_id,
        name: model.name,
        is_default: model.is_default,
        last_used_at: model.last_used_at,
        attachment: model.attachment,
        modalities: model.modalities,
        open_weights: model.open_weights,
        reasoning: model.reasoning,
        reasoning_options: model.reasoning_options,
        release_date: model.release_date,
        temperature: model.temperature,
        tool_call: model.tool_call,
        knowledge: model.knowledge,
        context_limit: model.context_limit,
        output_limit: model.output_limit,
        is_custom_metadata: model.is_custom_metadata,
        upstream_metadata: model.upstream_metadata,
        ...(model.catalogType ? { catalogType: model.catalogType } : {}),
        provider_name: model.provider_name,
        provider_driver: model.provider_driver,
        provider_enabled: model.provider_enabled,
        provider_logo: model.provider_logo,
    };
}

export async function getActiveModel(): Promise<ModelOption | null> {
    const model = await findDefaultModelWithProvider();
    if (!model) return null;
    const classified = (await withModelCatalogTypes([model]))[0]!;
    return composerOperation(classified) ? display(classified) : null;
}

export async function listModelOptions(
    options: { providerId?: number } = {}
): Promise<ModelOption[]> {
    return Promise.all(
        (await withModelCatalogTypes(await findModelsWithProvider(options)))
            .filter((model) => composerOperation(model) !== null)
            .map(display)
    );
}

export async function findModelOption(reference: ModelReference): Promise<ModelOption | null> {
    const model = await findModelByProviderAndModelId(reference);
    if (!model) return null;
    const classified = (await withModelCatalogTypes([model]))[0]!;
    return composerOperation(classified) ? display(classified) : null;
}
