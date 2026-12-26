import { describe, expect, it } from 'vitest';

import {
    createMiniappParameterResolver,
    type MiniappParameterSpecification,
} from '@/modules/miniapps/index';

import corpus from '../../fixtures/miniapps/parameters.v1.json';

describe('given the portable parameter contract examples', () => {
    it.each(corpus.cases)('user $name', (scenario) => {
        const profile = corpus.profiles[scenario.profile as keyof typeof corpus.profiles];
        const specification: MiniappParameterSpecification = { schema: profile.schema };
        // Malformed defaults are deliberately part of this cross-language input corpus.
        if ('defaults' in profile) Object.assign(specification, { defaults: profile.defaults });
        const resolve = () =>
            createMiniappParameterResolver(specification)(
                scenario.arguments,
                scenario.fixedBindings
            );
        if ('error' in scenario) {
            expect(resolve).toThrowError(expect.objectContaining({ code: scenario.error }));
        } else {
            expect(resolve()).toEqual(scenario.expected);
        }
    });
});
