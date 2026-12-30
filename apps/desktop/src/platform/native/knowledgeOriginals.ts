import { invoke } from './invoke';

export const knowledgeOriginals = {
    save(itemId: string, mime: string, sha256: string, payload: string): Promise<string> {
        return invoke('knowledge_original_save', { itemId, mime, sha256, payload });
    },
    delete(itemId: string): Promise<void> {
        return invoke('knowledge_original_delete', { itemId });
    },
};
