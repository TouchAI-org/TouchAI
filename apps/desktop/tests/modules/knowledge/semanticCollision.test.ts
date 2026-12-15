import { describe, expect, it, vi } from 'vitest';

import type { KnowledgeItemSnapshot } from '../../../src/modules/knowledge/contracts';
import * as indexing from '../../../src/modules/knowledge/indexing';
import {
    buildKnowledgeSemanticIndex,
    type KnowledgeSemanticIndex,
} from '../../../src/modules/knowledge/semantic';

// A bounded collision: every fingerprint is forced equal, so no real hash pair is being hunted.
vi.mock('../../../src/modules/knowledge/indexing', async (importOriginal) => {
    const actual = await importOriginal<typeof indexing>();
    return { ...actual, knowledgeFingerprint: () => 'collided' };
});

/** Length and code-point sum separate these fixtures; they are not a unique encoding. */
function vectorOf(text: string): number[] {
    return [
        [...text].length,
        [...text].reduce((total, one) => total + (one.codePointAt(0) ?? 0), 0),
    ];
}

function saved(id: string, title: string, body: string): KnowledgeItemSnapshot {
    return {
        id,
        site_instance: 'linux.do',
        object_key: `topic:${id}`,
        target_key: 'whole',
        title,
        author: null,
        body,
        body_origin: null,
        content_hash: null,
        note: null,
        coverage: 'full',
        open_url: `https://linux.do/t/${id}`,
        open_precision: 'exact',
        selector_kind: null,
        selector_value: null,
        original_path: null,
        original_mime: null,
        original_bytes: null,
        original_sha256: null,
        saved_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-01T00:00:00.000Z',
    };
}

interface Checkpoint {
    index: KnowledgeSemanticIndex;
    total: number;
}

describe('user builds an index whose chunks all report the same fingerprint', () => {
    it('user saves passages of one item that collide on fingerprint when the index is built then each keeps its own vector', async () => {
        const body = Array.from({ length: 18 }, (_, one) => `第${one}段`).join('\n\n');
        const checkpoints: Checkpoint[] = [];
        const index = await buildKnowledgeSemanticIndex(
            'granite-97m',
            [saved('a', '养猫', body)],
            {
                async embed(texts) {
                    return texts.map(vectorOf);
                },
            },
            undefined,
            undefined,
            undefined,
            (partial, total) => {
                checkpoints.push({ index: partial, total });
            }
        );
        expect(checkpoints).toHaveLength(1);
        const partial = checkpoints[0]!.index;
        for (const served of [partial, index]) {
            const third = served.chunks.find((chunk) => chunk.text === '养猫\n\n第3段');
            const fourth = served.chunks.find((chunk) => chunk.text === '养猫\n\n第4段');
            expect(third?.fingerprint).toBe(fourth?.fingerprint);
            expect(third?.vector).toEqual(vectorOf('养猫\n\n第3段'));
            expect(fourth?.vector).toEqual(vectorOf('养猫\n\n第4段'));
            expect(third?.vector).not.toEqual(fourth?.vector);
        }
        expect(checkpoints[0]!.total).toBe(18);
        expect(partial.chunks).toHaveLength(16);
        expect(index.chunks).toHaveLength(18);
        expect(new Set(index.chunks.map((chunk) => chunk.vector.join())).size).toBe(18);
    });
});
