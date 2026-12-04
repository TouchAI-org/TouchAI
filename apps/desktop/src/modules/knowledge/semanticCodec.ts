// Copyright (c) 2026. 千诚. Licensed under GPL v3

import type { KnowledgeSemanticChunk, KnowledgeSemanticIndex } from './semantic';

const MAGIC = [0x54, 0x4b, 0x42, 0x31]; // TKB1
const HEADER_BYTES = 8;

/**
 * Compact index payload: a JSON metadata block followed by one little-endian f32 vector per
 * chunk. JSON alone would inflate a 10k-chunk index by an order of magnitude.
 */
export function encodeKnowledgeSemanticIndex(index: KnowledgeSemanticIndex): Uint8Array {
    const chunks = index.chunks.map((chunk) => ({
        itemId: chunk.itemId,
        title: chunk.title,
        openUrl: chunk.openUrl,
        siteInstance: chunk.siteInstance,
        savedAt: chunk.savedAt,
        chunkIndex: chunk.chunkIndex,
        field: chunk.field,
        start: chunk.start,
        end: chunk.end,
        text: chunk.text,
        fingerprint: chunk.fingerprint,
    }));
    const metadata = new TextEncoder().encode(
        JSON.stringify({
            modelId: index.modelId,
            dimension: index.dimension,
            builtAt: index.builtAt,
            chunks,
        })
    );
    const vectors = index.chunks.length * index.dimension * 4;
    const output = new Uint8Array(HEADER_BYTES + metadata.length + vectors);
    output.set(MAGIC, 0);
    new DataView(output.buffer).setUint32(4, metadata.length, true);
    output.set(metadata, HEADER_BYTES);
    let offset = HEADER_BYTES + metadata.length;
    for (const chunk of index.chunks) {
        if (chunk.vector.length !== index.dimension) {
            throw new Error('knowledge_index_dimension_mismatch');
        }
        for (const value of chunk.vector) {
            new DataView(output.buffer).setFloat32(offset, value, true);
            offset += 4;
        }
    }
    return output;
}

export function decodeKnowledgeSemanticIndex(bytes: Uint8Array): KnowledgeSemanticIndex {
    if (bytes.length < HEADER_BYTES || MAGIC.some((value, index) => bytes[index] !== value)) {
        throw new Error('knowledge_index_invalid_header');
    }
    const metadataLength = new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true);
    if (metadataLength === 0 || HEADER_BYTES + metadataLength > bytes.length) {
        throw new Error('knowledge_index_invalid_metadata');
    }
    const metadata = JSON.parse(
        new TextDecoder().decode(bytes.subarray(HEADER_BYTES, HEADER_BYTES + metadataLength))
    ) as Omit<KnowledgeSemanticIndex, 'chunks'> & {
        chunks: Omit<KnowledgeSemanticChunk, 'vector'>[];
    };
    if (
        typeof metadata.modelId !== 'string' ||
        !Number.isInteger(metadata.dimension) ||
        metadata.dimension <= 0 ||
        !Array.isArray(metadata.chunks)
    ) {
        throw new Error('knowledge_index_invalid_metadata');
    }
    const expected =
        HEADER_BYTES + metadataLength + metadata.chunks.length * metadata.dimension * 4;
    if (bytes.length !== expected) {
        throw new Error('knowledge_index_invalid_length');
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    let offset = HEADER_BYTES + metadataLength;
    const chunks: KnowledgeSemanticChunk[] = metadata.chunks.map((chunk) => {
        const vector: number[] = [];
        for (let index = 0; index < metadata.dimension; index += 1) {
            const value = view.getFloat32(offset, true);
            if (!Number.isFinite(value)) {
                throw new Error('knowledge_index_invalid_vector');
            }
            vector.push(value);
            offset += 4;
        }
        return { ...chunk, field: chunk.field === 'note' ? 'note' : 'body', vector };
    });
    return {
        modelId: metadata.modelId,
        dimension: metadata.dimension,
        builtAt: metadata.builtAt,
        chunks,
    };
}

export function bytesToBase64(bytes: Uint8Array): string {
    let binary = '';
    const step = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += step) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + step));
    }
    return btoa(binary);
}

export function base64ToBytes(value: string): Uint8Array {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
}
