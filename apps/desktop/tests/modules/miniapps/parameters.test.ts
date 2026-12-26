import { describe, expect, it } from 'vitest';

import { createMiniappParameterResolver } from '@/modules/miniapps/index';

import { loanManifest } from '../../fixtures/miniapps/fixtures';

describe('given an application has defaults and fixed parameter bindings', () => {
    const specification = () => loanManifest().contributes.entries[0]!.parameters;

    it('user gets defaults only for missing values when submitting valid arguments', () => {
        const resolve = createMiniappParameterResolver(specification());
        expect(resolve({ principal: 1000000 }, { termMonths: 360 })).toEqual({
            principal: 1000000,
            termMonths: 360,
            currency: 'CNY',
        });
    });

    it.each([360, 12, null])(
        'user cannot supply a fixed field even when its value is %s',
        (value) => {
            const resolve = createMiniappParameterResolver(specification());
            expect(() =>
                resolve({ principal: 1, termMonths: value }, { termMonths: 360 })
            ).toThrowError(expect.objectContaining({ code: 'FIXED_PARAM' }));
        }
    );

    it.each([
        { principal: '100' },
        { principal: null },
        { principal: 0 },
        { principal: 1, extra: true },
        {},
    ])(
        'user gets validation errors without coercion or dropped fields when submitting %j',
        (args) => {
            expect(() => createMiniappParameterResolver(specification())(args)).toThrowError(
                expect.objectContaining({ code: 'INVALID_PARAMS' })
            );
        }
    );

    it('user keeps nested objects intact instead of receiving a silent deep merge', () => {
        const resolve = createMiniappParameterResolver({
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    settings: {
                        type: 'object',
                        additionalProperties: false,
                        properties: { left: { type: 'integer' }, right: { type: 'integer' } },
                        required: ['left', 'right'],
                    },
                },
                required: ['settings'],
            },
            defaults: { settings: { left: 1, right: 2 } },
        });
        expect(() => resolve({ settings: { left: 3 } })).toThrowError(
            expect.objectContaining({ code: 'INVALID_PARAMS' })
        );
        expect(resolve({ settings: { left: 3, right: 4 } })).toEqual({
            settings: { left: 3, right: 4 },
        });
    });

    it('user cannot bypass sibling constraints with an enum value', () => {
        const resolve = createMiniappParameterResolver({
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: { amount: { type: 'number', enum: [1, 10], minimum: 5 } },
                required: ['amount'],
            },
        });
        expect(() => resolve({ amount: 1 })).toThrowError();
        expect(resolve({ amount: 10 })).toEqual({ amount: 10 });
    });

    it('user gets Unicode character length validation when entering non-BMP text', () => {
        const resolve = createMiniappParameterResolver({
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: { text: { type: 'string', maxLength: 1 } },
                required: ['text'],
            },
        });
        expect(resolve({ text: '𠮷' })).toEqual({ text: '𠮷' });
    });

    it.each(['$ref', 'pattern', 'if', 'default', 'unknownKeyword'])(
        'user sees an unsupported schema error rather than ignored %s constraints',
        (keyword) => {
            const spec = specification();
            Object.assign(spec.schema.properties.principal, {
                [keyword]: 'https://example.com/schema',
            });
            expect(() => createMiniappParameterResolver(spec)).toThrowError(
                expect.objectContaining({ code: 'INVALID_SCHEMA' })
            );
        }
    );

    it('user cannot mutate future invocations by changing an earlier result or original defaults', () => {
        const spec = specification();
        const resolve = createMiniappParameterResolver(spec);
        spec.defaults.currency = 'USD';
        const result = resolve({ principal: 2 });
        expect(result.currency).toBe('CNY');
        expect(() => Object.assign(result, { currency: 'USD' })).toThrow();
        expect(resolve({ principal: 3 }).currency).toBe('CNY');
    });

    it('user cannot smuggle non-JSON or oversized values into an invocation', () => {
        const resolve = createMiniappParameterResolver(specification());
        for (const value of [NaN, Infinity, undefined, () => 1]) {
            expect(() => resolve({ principal: value })).toThrowError();
        }
        expect(() => resolve({ principal: 1, currency: 'x'.repeat(300000) })).toThrowError();
        expect(() =>
            resolve(JSON.parse('{"__proto__":{"admin":true},"principal":1}'))
        ).toThrowError();
    });

    it('user can omit defaults when the final object requires a minimum number of properties', () => {
        const spec = specification();
        Object.assign(spec.schema, { minProperties: 3 });
        Reflect.deleteProperty(spec, 'defaults');
        const resolve = createMiniappParameterResolver(spec);
        expect(resolve({ principal: 100, termMonths: 12, currency: 'CNY' })).toEqual({
            principal: 100,
            termMonths: 12,
            currency: 'CNY',
        });
    });

    it('user gets an invalid schema error when a parameter-free app declares null defaults', () => {
        const specification = {
            schema: { type: 'object', additionalProperties: false, properties: {} },
        };
        Object.assign(specification, { defaults: null });
        expect(() => createMiniappParameterResolver(specification)).toThrowError(
            expect.objectContaining({ code: 'INVALID_SCHEMA' })
        );
    });

    it('user sees the missing field location without the invalid value in validation errors', () => {
        const resolve = createMiniappParameterResolver(specification());
        expect(() => resolve({})).toThrowError(
            expect.objectContaining({
                issues: expect.arrayContaining([{ path: '/principal', reason: 'required' }]),
            })
        );
    });

    it('user gets bounded schema compilation when a package declares excessive fields', () => {
        const properties = Object.fromEntries(
            Array.from({ length: 300 }, (_, index) => [`p${index}`, { type: 'number' }])
        );
        expect(() =>
            createMiniappParameterResolver({
                schema: { type: 'object', additionalProperties: false, properties },
            })
        ).toThrowError(expect.objectContaining({ code: 'INVALID_SCHEMA' }));
    });
});

describe('given a monitoring app accepts a bounded list and optional reset state', () => {
    const resolve = () =>
        createMiniappParameterResolver({
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    tickers: {
                        type: 'array',
                        items: { type: 'string', minLength: 1, maxLength: 12 },
                        uniqueItems: true,
                        minItems: 1,
                        maxItems: 4,
                    },
                    confirmed: { type: 'boolean' },
                    pending: { type: 'null' },
                },
                required: ['tickers', 'confirmed', 'pending'],
            },
        });

    it('user can submit distinct symbols and an explicit unconfirmed state', () => {
        expect(resolve()({ tickers: ['AAPL', 'MSFT'], confirmed: false, pending: null })).toEqual({
            tickers: ['AAPL', 'MSFT'],
            confirmed: false,
            pending: null,
        });
    });

    it.each([
        { tickers: [] },
        { tickers: ['AAPL', 'AAPL'] },
        { tickers: ['A', 'B', 'C', 'D', 'E'] },
        { tickers: [''] },
    ])('user sees invalid symbol selections rejected when submitting $tickers', ({ tickers }) => {
        expect(() => resolve()({ tickers, confirmed: false, pending: null })).toThrowError(
            expect.objectContaining({ code: 'INVALID_PARAMS' })
        );
    });
});
