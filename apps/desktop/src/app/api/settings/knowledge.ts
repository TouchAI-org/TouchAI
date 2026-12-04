import { knowledgeExtensionHost } from '@/platform/native/knowledgeExtension';
import { knowledgeModels } from '@/platform/native/knowledgeModels';

export type { KnowledgeExtensionHostStatus } from '@/platform/native/knowledgeExtension';
export type { KnowledgeIndexStatus, KnowledgeModelStatus } from '@/platform/native/knowledgeModels';
export const knowledgeModelSettings = knowledgeModels;
export const knowledgeExtensionSettings = knowledgeExtensionHost;
