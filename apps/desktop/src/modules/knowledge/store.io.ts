// Copyright (c) 2026. 千诚. Licensed under GPL v3

import {
    deleteKnowledgeItem,
    findKnowledgeItemByIdentity,
    getKnowledgeItem,
    insertKnowledgeItemIfAbsent,
    listKnowledgeItems,
    searchKnowledgeItems,
    updateKnowledgeItemNote,
} from '@database/queries/knowledgeItems';

import type { KnowledgeItemRecordInput, KnowledgeStore } from './contracts';

/**
 * Implements the knowledge storage port with the real query layer. No validation and no
 * caching happen here.
 */
export function createKnowledgeStore(): KnowledgeStore {
    return {
        findByIdentity: (siteInstance, objectKey, targetKey) =>
            findKnowledgeItemByIdentity(siteInstance, objectKey, targetKey),
        getById: (id) => getKnowledgeItem(id),
        search: (query, limit) => searchKnowledgeItems(query, limit),
        listAll: () => listKnowledgeItems(),
        remove: (id) => deleteKnowledgeItem(id),
        updateNote: (id, note, expectedNote) => updateKnowledgeItemNote(id, note, expectedNote),
        insertIfAbsent: (input: KnowledgeItemRecordInput) => insertKnowledgeItemIfAbsent(input),
    };
}
