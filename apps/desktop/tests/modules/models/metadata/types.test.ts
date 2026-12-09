import { buildCatalog } from '@touchai/models/catalog';
import { describe, expect, it } from 'vitest';

import { buildMetadataList } from '@/modules/models/metadata/catalog.io';

import { buildCatalog as buildSnapshot } from '../../../../scripts/update-model-metadata.mjs';

const model = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: id, ...extra });

describe.each([
    ['live refresh', buildCatalog],
    ['bundled snapshot', buildSnapshot],
] as const)('given explicit catalog types in the %s', (_name, build) => {
    it('user receives the declared type when matching an exact model id without a supplier mapping', () => {
        const catalog = build({
            openai: {
                models: {
                    'text-embedding-3-small': model('text-embedding-3-small', {
                        type: 'embedding',
                    }),
                },
            },
        });
        expect(catalog.models['text-embedding-3-small']).toMatchObject({ type: 'embedding' });
    });

    it('user keeps explicit aliases typed when a canonical identity is declared but not family or inferred spellings', () => {
        const catalog = build({
            vendor: {
                models: {
                    'Vector-V1': model('vector-api-id', {
                        type: 'embedding',
                        canonical_model_id: 'vendor/vector-v1',
                        family: 'vector',
                    }),
                },
            },
        });
        const typed = Object.entries(catalog.models)
            .filter(([, value]) => value.type !== undefined)
            .map(([id]) => id)
            .sort();
        expect(typed).toEqual(['Vector-V1', 'vector-api-id', 'vendor/vector-v1']);
        expect(catalog.alias.vector).toBe('vendor/vector-v1');
        expect(catalog.models['vector-v1']?.type).toBeUndefined();
    });

    it('user sees conflicting declarations as unknown regardless of supplier order or owner priority', () => {
        const a = { models: { shared: model('shared', { type: 'embedding' }) } };
        const b = { models: { shared: model('shared', { type: 'chat' }) } };
        for (const raw of [
            { a, b },
            { b, a },
        ]) {
            expect(build(raw).models.shared?.type).toBeUndefined();
        }
    });

    it('user keeps a missing declaration unknown without letting it erase another explicit declaration', () => {
        const catalog = build({
            a: {
                models: {
                    shared: model('shared'),
                    unknown: model('unknown', {
                        family: 'embedding',
                        modalities: { input: ['text'], output: ['image'] },
                    }),
                },
            },
            b: { models: { shared: model('shared', { type: 'reranking' }) } },
        });
        expect(catalog.models.shared?.type).toBe('reranking');
        expect(catalog.models.unknown?.type).toBeUndefined();
    });

    it('user does not inherit a type through an alias that names two different canonical models', () => {
        const catalog = build({
            a: {
                models: {
                    shared: model('shared', { type: 'embedding', canonical_model_id: 'a/vector' }),
                },
            },
            b: {
                models: {
                    shared: model('shared', { type: 'embedding', canonical_model_id: 'b/vector' }),
                },
            },
        });
        expect(catalog.models.shared?.type).toBeUndefined();
        expect(catalog.models['a/vector']?.type).toBe('embedding');
        expect(catalog.models['b/vector']?.type).toBe('embedding');
    });

    it('user recognizes an exact id when only some suppliers also declare its canonical identity', () => {
        const catalog = build({
            openai: {
                models: {
                    'text-embedding-3-small': model('text-embedding-3-small', {
                        type: 'embedding',
                    }),
                },
            },
            sap: {
                models: {
                    'text-embedding-3-small': model('text-embedding-3-small', {
                        type: 'embedding',
                        canonical_model_id: 'openai/text-embedding-3-small',
                    }),
                },
            },
        });
        expect(catalog.models['text-embedding-3-small']?.type).toBe('embedding');
        expect(catalog.models['openai/text-embedding-3-small']?.type).toBe('embedding');
    });

    it('user keeps catalog metadata when a type is malformed or not recognized yet', () => {
        const catalog = build({
            vendor: {
                models: {
                    malformed: model('malformed', { type: { embedding: true } }),
                    future: model('future', { type: 'future-type' }),
                },
            },
        });
        expect(catalog.models.malformed).toMatchObject({ name: 'malformed' });
        expect(catalog.models.malformed?.type).toBeUndefined();
        expect(catalog.models.future?.type).toBe('future-type');
    });

    it('user does not inherit a classification from a different case-sensitive id without an explicit identity link', () => {
        const catalog = build({
            vendor: {
                models: {
                    Vector: model('Vector', { type: 'embedding' }),
                    vector: model('vector'),
                },
            },
        });
        expect(catalog.models.Vector?.type).toBe('embedding');
        expect(catalog.models.vector?.type).toBeUndefined();
    });
});

describe('given a catalog is prepared for offline persistence', () => {
    it('user keeps model types after normalizing a snapshot and preparing database rows', () => {
        const raw = {
            vendor: {
                models: { image: model('image', { type: 'image' }), unknown: model('unknown') },
            },
        };
        const snapshot = JSON.parse(JSON.stringify(buildSnapshot(raw)));
        const { metadataList } = buildMetadataList(snapshot);
        expect(metadataList.find((row) => row.model_id === 'image')).toMatchObject({
            model_type: 'image',
        });
        expect(metadataList.find((row) => row.model_id === 'unknown')).toMatchObject({
            model_type: null,
        });
    });
});
