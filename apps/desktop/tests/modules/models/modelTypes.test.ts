import { describe, expect, it } from 'vitest';

import { getModelTypes } from '@/app/api/models/catalog';

describe('given model type declarations for display', () => {
    it.each([
        ['chat', ['chat']],
        ['image', ['image']],
        ['embedding', ['embedding']],
        ['reranking', ['rerank']],
        ['video', []],
    ] as const)(
        'user reads an exact catalog classification %s without endpoint declarations then sees the matching display type',
        (catalogType, types) => {
            expect(getModelTypes({ catalogType })).toEqual(types);
        }
    );

    it.each([{}, { decision: {} }])(
        'user receives explicit operations %j with an image catalog hint then does not receive an unsupported image label',
        (operations) => {
            expect(
                getModelTypes({
                    catalogType: 'image',
                    upstream_metadata: JSON.stringify({ operations: JSON.stringify(operations) }),
                })
            ).toEqual([]);
        }
    );

    it('user receives operations in a different order then sees every type in a consistent order', () => {
        expect(
            getModelTypes({
                upstream_metadata: JSON.stringify({
                    operations: JSON.stringify({
                        rerank: {},
                        embedding: {},
                        image: {},
                        language: {},
                    }),
                }),
            })
        ).toEqual(['chat', 'image', 'embedding', 'rerank']);
    });
});
