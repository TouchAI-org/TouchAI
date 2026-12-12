// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { beforeEach, describe, expect, it } from 'vitest';

import { setLocale } from '@/i18n';
import { mapErrorToUserCategory } from '@/i18n/errorCategory';
import { classifyErrorCategory } from '@/utils/errorCategory';

describe('user-facing error categorization', () => {
    beforeEach(() => {
        setLocale('zh-CN');
    });

    it('user given low-level network and DNS failures when formatted for UI then sees only the network category message', () => {
        for (const err of [
            new Error('getaddrinfo ENOTFOUND api.example.com'),
            new Error('request timed out after 30000ms'),
            new Error('TLS handshake failed: net::ERR_CERT_AUTHORITY_INVALID'),
        ]) {
            const result = mapErrorToUserCategory(err);
            expect(result.category).toBe('network');
            expect(result.message).toBe('网络异常');
            expect(result.message).not.toMatch(/ENOTFOUND|TLS|30000ms/i);
        }
    });

    it('user given auth, service, format, file, and unknown failures when categorized then lands in the six high-level buckets', () => {
        expect(classifyErrorCategory(new Error('HTTP 401 Unauthorized: invalid_api_key'))).toBe(
            'auth'
        );
        expect(classifyErrorCategory(new Error('HTTP 502 Bad Gateway from upstream'))).toBe(
            'service'
        );
        expect(classifyErrorCategory(new SyntaxError('Unexpected token } in JSON'))).toBe('format');
        expect(classifyErrorCategory({ code: 'ENOENT', message: 'no such file' })).toBe('file');
        expect(classifyErrorCategory(new Error('SQLITE_BUSY: database is locked'))).toBe('action');
    });

    it('user given module-specific concise overrides when an error occurs then sees the module wording instead of the default label', () => {
        const result = mapErrorToUserCategory(new Error('HTTP 401 Unauthorized'), {
            auth: '密钥无效',
        });

        expect(result.category).toBe('auth');
        expect(result.message).toBe('密钥无效');
    });

    it('user given English locale when formatting a network error then sees concise English copy', () => {
        setLocale('en-US');
        expect(mapErrorToUserCategory(new Error('ECONNREFUSED')).message).toBe('Network error');
    });
});
