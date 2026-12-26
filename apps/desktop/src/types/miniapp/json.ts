// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import { MiniappContractError, type MiniappErrorCode } from '@/types/miniapp/errors';

export type JsonValue =
    | null
    | boolean
    | number
    | string
    | readonly JsonValue[]
    | { readonly [key: string]: JsonValue };
export type JsonObject = { readonly [key: string]: JsonValue };
export type DeepReadonly<T> = T extends object
    ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T;

const MAX_JSON_BYTES = 256 * 1024;
const MAX_JSON_NODES = 10000;
const MAX_JSON_DEPTH = 32;
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function isSafeKey(key: string): boolean {
    return (
        key.length > 0 && key.length <= 128 && !RESERVED_KEYS.has(key) && !hasControlCharacters(key)
    );
}

export function hasControlCharacters(value: string): boolean {
    return Array.from(value).some(
        (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127
    );
}

/** Reject non-JSON inputs before cloning: JSON.stringify alone drops or coerces them. */
export function copyBoundedJson(value: unknown, code: MiniappErrorCode): JsonValue {
    const ancestors = new Set<object>();
    let nodes = 0;
    let contentLength = 0;
    const fail = (): never => {
        throw new MiniappContractError(code, [{ path: '', reason: 'invalid-or-excessive-json' }]);
    };
    const visit = (input: unknown, depth: number): void => {
        if (++nodes > MAX_JSON_NODES || depth > MAX_JSON_DEPTH) fail();
        if (input === null || typeof input === 'boolean') return;
        if (typeof input === 'string') {
            contentLength += input.length;
            if (contentLength > MAX_JSON_BYTES) fail();
            return;
        }
        if (typeof input === 'number') {
            if (!Number.isFinite(input)) fail();
            return;
        }
        if (typeof input !== 'object' || input === null) fail();
        const object = input as object;
        const array = Array.isArray(object);
        if (
            !array &&
            Object.getPrototypeOf(object) !== Object.prototype &&
            Object.getPrototypeOf(object) !== null
        )
            fail();
        if (ancestors.has(object) || Object.getOwnPropertySymbols(object).length) fail();
        ancestors.add(object);
        const descriptors = Object.getOwnPropertyDescriptors(object);
        const keys = Object.keys(descriptors);
        if (array && keys.length !== (object as unknown[]).length + 1) fail();
        for (const key of keys) {
            if (array && key === 'length') continue;
            const descriptor = descriptors[key]!;
            if (!isSafeKey(key) || !('value' in descriptor) || !descriptor.enumerable) fail();
            if (array && !/^(0|[1-9][0-9]*)$/u.test(key)) fail();
            if (!array) {
                contentLength += key.length;
                if (contentLength > MAX_JSON_BYTES) fail();
            }
            visit(descriptor.value, depth + 1);
        }
        ancestors.delete(object);
    };
    visit(value, 0);
    // Bound aggregate content before serialization; escapes and UTF-8 need the exact check below.
    const serialized = JSON.stringify(value);
    if (new TextEncoder().encode(serialized).byteLength > MAX_JSON_BYTES) fail();
    return JSON.parse(serialized) as JsonValue;
}

export function copyJsonObject(value: unknown, code: MiniappErrorCode): JsonObject {
    const copied = copyBoundedJson(value, code);
    if (copied === null || Array.isArray(copied) || typeof copied !== 'object') {
        throw new MiniappContractError(code, [{ path: '', reason: 'expected-object' }]);
    }
    return copied as JsonObject;
}

export function freezeJson<T>(value: T): T {
    if (value !== null && typeof value === 'object') {
        for (const child of Object.values(value)) freezeJson(child);
        Object.freeze(value);
    }
    return value;
}
