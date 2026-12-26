// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import Ajv2020, { type ErrorObject } from 'ajv/dist/2020.js';

import { MiniappContractError, type MiniappValidationIssue } from '@/types/miniapp/errors';
import { copyJsonObject, freezeJson, type JsonObject, type JsonValue } from '@/types/miniapp/json';

export interface MiniappParameterSpecification {
    readonly schema: Readonly<Record<string, unknown>>;
    readonly defaults?: Readonly<Record<string, unknown>>;
}

const COMMON_KEYS = ['$schema', 'type', 'title', 'description'];
const SCALAR_KEYS = ['enum', 'const'];
const TYPE_KEYS: Readonly<Record<string, readonly string[]>> = {
    object: ['properties', 'required', 'additionalProperties', 'minProperties', 'maxProperties'],
    array: ['items', 'minItems', 'maxItems', 'uniqueItems'],
    string: ['minLength', 'maxLength'],
    number: ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf'],
    integer: ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf'],
    boolean: [],
    null: [],
};

function requireSupportedSchema(schema: JsonObject, depth = 0, budget = { nodes: 0 }): void {
    const type = schema.type;
    const allowed =
        typeof type === 'string' && Object.prototype.hasOwnProperty.call(TYPE_KEYS, type)
            ? TYPE_KEYS[type]
            : undefined;
    if (!allowed || depth > 12 || ++budget.nodes > 256) {
        throw new MiniappContractError('INVALID_SCHEMA', [
            { path: '', reason: 'unsupported-schema-type-or-depth' },
        ]);
    }
    for (const key of Object.keys(schema)) {
        if (
            !COMMON_KEYS.includes(key) &&
            !allowed.includes(key) &&
            !(type !== 'object' && type !== 'array' && SCALAR_KEYS.includes(key))
        ) {
            throw new MiniappContractError('INVALID_SCHEMA', [
                { path: key, reason: 'unsupported-schema-keyword' },
            ]);
        }
    }
    if (
        schema.enum !== undefined &&
        (!Array.isArray(schema.enum) ||
            schema.enum.length > 128 ||
            schema.enum.some((value) => value !== null && typeof value === 'object'))
    ) {
        throw new MiniappContractError('INVALID_SCHEMA', [
            { path: 'enum', reason: 'invalid-or-excessive-enum' },
        ]);
    }
    if (schema.const !== undefined && schema.const !== null && typeof schema.const === 'object') {
        throw new MiniappContractError('INVALID_SCHEMA', [
            { path: 'const', reason: 'expected-scalar' },
        ]);
    }
    if (
        schema.$schema !== undefined &&
        schema.$schema !== 'https://json-schema.org/draft/2020-12/schema'
    ) {
        throw new MiniappContractError('INVALID_SCHEMA', [
            { path: '$schema', reason: 'unsupported-schema-version' },
        ]);
    }
    if (type === 'object') {
        if (
            schema.additionalProperties !== false ||
            !schema.properties ||
            typeof schema.properties !== 'object' ||
            Array.isArray(schema.properties)
        ) {
            throw new MiniappContractError('INVALID_SCHEMA', [
                { path: '', reason: 'object-must-declare-properties' },
            ]);
        }
        const children = Object.values(schema.properties);
        if (children.length > 128) throw new MiniappContractError('INVALID_SCHEMA');
        for (const child of children) visitChildSchema(child, depth, budget);
    }
    if (type === 'array') visitChildSchema(schema.items, depth, budget);
}

function visitChildSchema(
    child: JsonValue | undefined,
    depth: number,
    budget: { nodes: number }
): void {
    if (!child || typeof child !== 'object' || Array.isArray(child)) {
        throw new MiniappContractError('INVALID_SCHEMA', [
            { path: '', reason: 'expected-typed-schema' },
        ]);
    }
    requireSupportedSchema(child as JsonObject, depth + 1, budget);
}

function validationIssues(errors: ErrorObject[] | null | undefined): MiniappValidationIssue[] {
    return (errors ?? []).slice(0, 32).map((error) => {
        const field: unknown =
            error.keyword === 'required'
                ? error.params.missingProperty
                : error.keyword === 'additionalProperties'
                  ? error.params.additionalProperty
                  : undefined;
        const suffix =
            typeof field === 'string' ? `/${field.replace(/~/gu, '~0').replace(/\//gu, '~1')}` : '';
        return { path: error.instancePath + suffix, reason: error.keyword };
    });
}

export function createMiniappParameterResolver(specification: MiniappParameterSpecification) {
    const schema = copyJsonObject(specification.schema, 'INVALID_SCHEMA');
    if (schema.type !== 'object') throw new MiniappContractError('INVALID_SCHEMA');
    requireSupportedSchema(schema);
    const defaults = copyJsonObject(
        specification.defaults === undefined ? {} : specification.defaults,
        'INVALID_SCHEMA'
    );
    // Each resolver owns its validators; no unbounded package/schema cache is retained.
    const validator = new Ajv2020({
        strict: true,
        allErrors: true,
        ownProperties: true,
        useDefaults: false,
        coerceTypes: false,
        removeAdditional: false,
        addUsedSchema: false,
        logger: false,
    });
    let validate;
    try {
        validate = validator.compile(schema);
        const validateDefaults = validator.compile({ ...schema, required: [], minProperties: 0 });
        if (!validateDefaults(defaults)) {
            throw new MiniappContractError(
                'INVALID_SCHEMA',
                validationIssues(validateDefaults.errors)
            );
        }
    } catch (error) {
        if (error instanceof MiniappContractError) throw error;
        throw new MiniappContractError('INVALID_SCHEMA', [{ path: '', reason: 'invalid-schema' }]);
    }

    return (argumentsValue: unknown = {}, fixedValue: unknown = {}): JsonObject => {
        const args = copyJsonObject(argumentsValue, 'INVALID_PARAMS');
        const fixed = copyJsonObject(fixedValue, 'INVALID_PARAMS');
        const overridden = Object.keys(fixed).filter((key) =>
            Object.prototype.hasOwnProperty.call(args, key)
        );
        if (overridden.length) {
            throw new MiniappContractError(
                'FIXED_PARAM',
                overridden.map((path) => ({ path, reason: 'fixed-field-supplied' }))
            );
        }
        const resolved = copyJsonObject({ ...defaults, ...args, ...fixed }, 'INVALID_PARAMS');
        if (!validate(resolved)) {
            throw new MiniappContractError('INVALID_PARAMS', validationIssues(validate.errors));
        }
        return freezeJson(resolved);
    };
}
