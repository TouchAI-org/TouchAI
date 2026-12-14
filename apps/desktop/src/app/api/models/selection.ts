import type { ModelSpeedMode, SelectableReasoningLevel } from '@touchai/models/contracts';
import { inject, type InjectionKey } from 'vue';

import { createWindowEvent } from '@/platform/windows/events';

export type { ModelOption, ModelReference } from '@/modules/models/public';
export { findModelOption, getActiveModel, listModelOptions } from '@/modules/models/public';

export const MODEL_OPTIONS_UPDATED_EVENT = 'ai-models:updated';
const changed = createWindowEvent<{ sourceId?: string; updatedAt: number }>(
    MODEL_OPTIONS_UPDATED_EVENT
);
export const onModelOptionsChanged = changed.on;

export interface ModelReasoningApi {
    read(): Promise<{
        levels: Record<number, SelectableReasoningLevel[]>;
        defaultLevels: Record<number, SelectableReasoningLevel>;
        speedModes: Record<number, ModelSpeedMode[]>;
    }>;
}

export const modelReasoningKey: InjectionKey<ModelReasoningApi> = Symbol(
    'touchai.models.reasoning'
);

export function useModelReasoning(): ModelReasoningApi {
    const api = inject(modelReasoningKey);
    if (!api) throw new Error('MAIN_EXECUTION_HOST_REQUIRED');
    return api;
}
