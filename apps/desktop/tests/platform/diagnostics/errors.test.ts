// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3

import { describe, expect, it } from 'vitest';

import { classifyError, requestFailureAttributes } from '@/platform/diagnostics/errors';

describe('user reads the failure reason of a failed request', () => {
    it('user gets a rate limit code when the message carries status 429', () => {
        expect(classifyError(new Error('HTTP 429 Too Many Requests'))).toBe(
            'provider.rate_limited'
        );
    });

    it('user gets no rate limit code when a longer number merely contains 429', () => {
        expect(classifyError(new Error('port 14290 refused'))).not.toBe('provider.rate_limited');
    });

    it('user gets an auth code when the message carries status 401', () => {
        expect(classifyError(new Error('401 Unauthorized'))).toBe('provider.auth');
    });

    it('user gets no auth code when a request id merely contains 401', () => {
        expect(classifyError(new Error('request id 40123 finished'))).not.toBe('provider.auth');
    });

    it('user diagnoses a wrapped provider failure without logging its private response', () => {
        const provider = Object.assign(new Error('private response and fixture-secret'), {
            name: 'AI_APICallError',
            statusCode: 401,
            responseBody: 'private response',
        });
        const classified = Object.assign(new Error('UNAUTHORIZED', { cause: provider }), {
            code: 'UNAUTHORIZED',
        });
        const failure = Object.assign(new Error('UNKNOWN', { cause: classified }), {
            code: 'UNKNOWN',
            retryable: false,
        });

        expect(requestFailureAttributes(failure)).toEqual({
            'error.code': 'provider.auth',
            'error.type': 'AI_APICallError',
            'http.response.status_code': 401,
            retryable: false,
        });
    });

    it('user keeps known failure metadata when an SDK retry wrapper contains a cause cycle', () => {
        const failure = Object.assign(new Error('RATE_LIMIT'), {
            code: 'RATE_LIMIT',
            details: { statusCode: 429 },
            cause: undefined as unknown,
        });
        failure.cause = failure;
        expect(requestFailureAttributes({ lastError: failure })).toEqual({
            'error.code': 'provider.rate_limited',
            'error.type': 'Error',
            'http.response.status_code': 429,
        });
    });

    it('user receives bounded metadata when a failure contains no recognizable status', () => {
        expect(requestFailureAttributes({ statusCode: 999, responseBody: 'private' })).toEqual({
            'error.code': 'unknown',
            'error.type': 'object',
        });
    });
});
