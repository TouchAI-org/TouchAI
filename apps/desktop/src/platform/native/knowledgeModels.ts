import { invoke } from './invoke';

export interface KnowledgeModelStatus {
    id: string;
    label: string;
    role: 'default' | 'quality' | 'light';
    installed: boolean;
    active: boolean;
    totalBytes: number;
    installedBytes: number;
    busy: boolean;
}

export interface KnowledgeIndexStatus {
    present: boolean;
    chunks: number | null;
    builtAt: string | null;
    bytes: number;
}

export const knowledgeModels = {
    status(): Promise<KnowledgeModelStatus[]> {
        return invoke('knowledge_model_status');
    },
    install(id: string): Promise<void> {
        return invoke('knowledge_model_install', { id });
    },
    select(id: string): Promise<void> {
        return invoke('knowledge_model_select', { id });
    },
    remove(id: string): Promise<void> {
        return invoke('knowledge_model_remove', { id });
    },
    cleanupPreview(): Promise<number> {
        return invoke('knowledge_model_cleanup_preview');
    },
    cleanup(): Promise<number> {
        return invoke('knowledge_model_cleanup');
    },
    embed(modelId: string, texts: readonly string[]): Promise<number[][]> {
        return invoke('knowledge_embed_texts', { modelId, texts });
    },
    indexLoad(modelId: string): Promise<string | null> {
        return invoke('knowledge_index_load', { modelId });
    },
    indexSave(modelId: string, payload: string, chunks: number, builtAt: string): Promise<void> {
        return invoke('knowledge_index_save', { modelId, payload, chunks, builtAt });
    },
    indexStatus(modelId: string): Promise<KnowledgeIndexStatus> {
        return invoke('knowledge_index_status', { modelId });
    },
    indexRemove(modelId: string): Promise<void> {
        return invoke('knowledge_index_remove', { modelId });
    },
};
