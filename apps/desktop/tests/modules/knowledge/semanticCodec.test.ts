import { describe, expect, it } from 'vitest';

import type { KnowledgeSemanticIndex } from '../../../src/modules/knowledge/semantic';
import {
    decodeKnowledgeSemanticIndex,
    encodeKnowledgeSemanticIndex,
} from '../../../src/modules/knowledge/semanticCodec';

const index: KnowledgeSemanticIndex = {
    modelId: 'granite-97m',
    dimension: 3,
    builtAt: '2026-12-01T00:00:00.000Z',
    chunks: [
        {
            itemId: 'a',
            title: 'A',
            openUrl: 'https://example.test/a',
            siteInstance: 'linux.do',
            savedAt: '2026-12-01T00:00:00.000Z',
            chunkIndex: 0,
            field: 'body',
            start: 0,
            end: 4,
            text: '猫粮',
            fingerprint: '12345678',
            vector: [0.6, 0.8, 0],
        },
        {
            itemId: 'b',
            title: 'B',
            openUrl: 'https://example.test/b',
            siteInstance: 'linux.do',
            savedAt: '2026-12-01T00:00:00.000Z',
            chunkIndex: 0,
            field: 'body',
            start: 0,
            end: 4,
            text: '狗粮',
            fingerprint: '87654321',
            vector: [0, 0.6, 0.8],
        },
    ],
};

describe('user reopens the app without losing the semantic index', () => {
    it('user gets the same chunks and vectors after an encode/decode round trip', () => {
        const decoded = decodeKnowledgeSemanticIndex(encodeKnowledgeSemanticIndex(index));
        expect(decoded.modelId).toBe(index.modelId);
        expect(decoded.dimension).toBe(3);
        expect(decoded.chunks.map((chunk) => chunk.text)).toEqual(['猫粮', '狗粮']);
        decoded.chunks.forEach((chunk, chunkIndex) => {
            chunk.vector.forEach((value, dimension) => {
                expect(value).toBeCloseTo(index.chunks[chunkIndex]!.vector[dimension]!, 5);
            });
            expect(chunk.fingerprint).toBe(index.chunks[chunkIndex]!.fingerprint);
        });
    });

    it('user gets no semantic rows from a damaged index instead of wrong vectors', () => {
        const bytes = encodeKnowledgeSemanticIndex(index);
        expect(() => decodeKnowledgeSemanticIndex(bytes.subarray(0, bytes.length - 4))).toThrow(
            'knowledge_index_invalid_length'
        );
        expect(() => decodeKnowledgeSemanticIndex(new Uint8Array([1, 2, 3]))).toThrow(
            'knowledge_index_invalid_header'
        );
    });
});
