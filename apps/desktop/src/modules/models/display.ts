import {
    type ModelCatalogType,
    type ModelSpeedMode,
    normalizeModelSpeedModes,
    type ProviderDriver,
} from '@touchai/models/contracts';

export function readDeclaredSpeedModes(upstreamMetadata: string | null): ModelSpeedMode[] {
    if (!upstreamMetadata) return [];
    try {
        const parsed: unknown = JSON.parse(upstreamMetadata);
        return parsed && typeof parsed === 'object' && 'speed_modes' in parsed
            ? normalizeModelSpeedModes(parsed.speed_modes)
            : [];
    } catch {
        return [];
    }
}

/** Ordinary model metadata has no connection credentials or executable handles. */
export interface ModelOption {
    imageControls?: ReturnType<typeof import('@touchai/models/catalog').imageControls>;
    id: number;
    created_at: string;
    updated_at: string;
    provider_id: number;
    model_id: string;
    name: string;
    is_default: number;
    last_used_at: string | null;
    attachment: number;
    modalities: string | null;
    open_weights: number;
    reasoning: number;
    reasoning_options: string | null;
    release_date: string | null;
    temperature: number;
    tool_call: number;
    knowledge: string | null;
    context_limit: number | null;
    output_limit: number | null;
    is_custom_metadata: number;
    upstream_metadata: string | null;
    catalogType?: ModelCatalogType;
    provider_name: string;
    provider_driver: ProviderDriver;
    provider_enabled: number;
    provider_logo: string;
}

export interface ModelReference {
    providerId: number;
    modelId: string;
}
