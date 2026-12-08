import type { ModelInfo } from '@touchai/models/contracts';
import { describe, expect, it } from 'vitest';

import { purposeModels } from '@/modules/models/purposes';

describe('given model types are catalog hints rather than endpoint capability declarations', () => {
    const models: ModelInfo[] = [
        { id: 'unknown', name: 'Unknown' },
        { id: 'chat', name: 'Chat', catalogType: 'chat' },
        { id: 'vector', name: 'Vector', catalogType: 'embedding' },
        { id: 'rank', name: 'Rank', catalogType: 'reranking' },
        { id: 'image', name: 'Image', catalogType: 'image' },
    ];

    it.each([
        ['embedding', 'vector'],
        ['rerank', 'rank'],
        ['image', 'image'],
        ['decision-emulated', 'chat'],
    ] as const)(
        'user sees the matching hint first when choosing %s without losing manually configurable models',
        (purpose, first) => {
            const choices = purposeModels(models, purpose);
            expect(choices[0]?.id).toBe(first);
            expect(new Set(choices.map((model) => model.id))).toEqual(
                new Set(models.map((model) => model.id))
            );
            expect(models[0]?.id).toBe('unknown');
            expect(choices.every((model) => model.capabilities?.operations === undefined)).toBe(
                true
            );
        }
    );

    it('user keeps upstream multi-operation declarations even when a catalog labels the model as chat only', () => {
        const multi: ModelInfo = {
            id: 'multi',
            name: 'Multi',
            catalogType: 'chat',
            capabilities: { operations: { language: {}, image: {} } },
        };
        const language: ModelInfo = {
            id: 'language',
            name: 'Language',
            catalogType: 'image',
            capabilities: { operations: { language: {} } },
        };
        expect(purposeModels([multi, language], 'image')).toEqual([multi]);
    });

    it('user never receives native decision support inferred from a chat type', () => {
        expect(purposeModels(models, 'decision')).toEqual(models);
        expect(
            purposeModels(
                [{ ...models[1]!, capabilities: { operations: { language: {} } } }],
                'decision'
            )
        ).toEqual([]);
    });

    it('user sees explicit endpoint support ahead of a matching catalog hint when choosing an operation', () => {
        const declared: ModelInfo = {
            id: 'declared',
            name: 'Declared',
            catalogType: 'chat',
            capabilities: { operations: { language: {}, image: {} } },
        };
        expect(
            purposeModels([...models, declared], 'image')
                .slice(0, 2)
                .map(({ id }) => id)
        ).toEqual(['declared', 'image']);
    });
});
