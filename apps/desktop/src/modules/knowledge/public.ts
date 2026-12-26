// Copyright (c) 2026. 千诚. Licensed under GPL v3

import {
    createKnowledgeService,
    type KnowledgeService,
    type KnowledgeServiceOptions,
} from './create';
import { createKnowledgeStore } from './store.io';

export * from './contracts';
export type { KnowledgeService, KnowledgeServiceOptions } from './create';
export { createKnowledgeService } from './create';
export type { KnowledgeFieldMatch } from './indexing';
export { findKnowledgeMatch, knowledgeFingerprint } from './indexing';
export type {
    KnowledgeEmbeddingPort,
    KnowledgeIndexPhase,
    KnowledgeIndexProgress,
    KnowledgeInvalidateReason,
    KnowledgeSemanticChunk,
    KnowledgeSemanticHit,
    KnowledgeSemanticIndex,
    KnowledgeSemanticReader,
    KnowledgeSemanticSource,
} from './semantic';
export {
    buildKnowledgeSemanticIndex,
    createKnowledgeSemanticReader,
    knowledgeIndexMatchesCorpus,
    knowledgeIndexProgress,
    notifyKnowledgeChanged,
    pauseKnowledgeIndex,
    resumeKnowledgeIndex,
    searchKnowledgeSemantic,
    subscribeKnowledgeIndex,
} from './semantic';
export {
    base64ToBytes,
    bytesToBase64,
    decodeKnowledgeSemanticIndex,
    encodeKnowledgeSemanticIndex,
} from './semanticCodec';
export { createKnowledgeStore } from './store.io';

/**
 * Assemble the knowledge module: validation lives in create, reads and writes go through
 * the query layer.
 */
export function createKnowledgeModule(options: KnowledgeServiceOptions = {}): KnowledgeService {
    return createKnowledgeService(createKnowledgeStore(), options);
}
