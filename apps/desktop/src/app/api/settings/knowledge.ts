import { inject, type InjectionKey } from 'vue';

import type { KnowledgeIndexProgress } from '@/app/api/windows/eventContracts';
import { knowledgeExtensionHost } from '@/platform/native/knowledgeExtension';
import { knowledgeModels } from '@/platform/native/knowledgeModels';

export type { KnowledgeIndexProgress } from '@/app/api/windows/eventContracts';
export type { KnowledgeExtensionHostStatus } from '@/platform/native/knowledgeExtension';
export type { KnowledgeIndexStatus, KnowledgeModelStatus } from '@/platform/native/knowledgeModels';
export const knowledgeModelSettings = knowledgeModels;
export const knowledgeExtensionSettings = knowledgeExtensionHost;

export interface KnowledgeIndexTask {
    progress(): KnowledgeIndexProgress;
    subscribe(watcher: (progress: KnowledgeIndexProgress) => void): () => void;
    refresh(): Promise<void>;
    pause(): Promise<void>;
    resume(): Promise<void>;
}

export const knowledgeIndexTaskKey: InjectionKey<KnowledgeIndexTask> = Symbol(
    'touchai.settings.knowledge-index'
);

export function useKnowledgeIndexTask(): KnowledgeIndexTask {
    const task = inject(knowledgeIndexTaskKey);
    if (!task) throw new Error('KNOWLEDGE_INDEX_CLIENT_UNAVAILABLE');
    return task;
}
