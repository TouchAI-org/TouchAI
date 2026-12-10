// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { t } from '@/i18n';

/**
 * Six high-level user-facing error categories (DESIGN.md § 4.2).
 *
 * Raw technical details (DNS codes, TLS errors, HTTP status codes, stack traces,
 * SQLite messages) stay strictly in diagnostic logs. Each feature module may
 * supply concise context-specific overrides per category while preserving these
 * six buckets.
 */
export type UserErrorCategory = 'network' | 'auth' | 'service' | 'format' | 'file' | 'action';

export interface UserErrorPresentation {
    category: UserErrorCategory;
    message: string;
}

const CATEGORY_KEYS: Record<UserErrorCategory, `common.error.${UserErrorCategory}`> = {
    network: 'common.error.network',
    auth: 'common.error.auth',
    service: 'common.error.service',
    format: 'common.error.format',
    file: 'common.error.file',
    action: 'common.error.action',
};

const NETWORK_PATTERN =
    /\b(?:network|fetch|timeout|timed out|dns|enotfound|econnrefused|econnreset|etimedout|socket|offline|tls|ssl|cert|net::err)\b/iu;
const AUTH_PATTERN =
    /\b(?:401|403|unauthorized|forbidden|unauthenticated|invalid[_ -]?api[_ -]?key|api key|credential|token expired|permission denied|access denied|auth(?:entication|orization)?)\b/iu;
const SERVICE_PATTERN =
    /\b(?:429|500|502|503|504|rate[_ -]?limit|too many requests|quota|service unavailable|bad gateway|gateway timeout|overloaded|upstream|server error)\b/iu;
const FORMAT_PATTERN =
    /\b(?:invalid format|malformed|syntaxerror|json\.parse|unexpected token|parse error|schema|validation|invalid url|invalid json|invalid shortcut)\b/iu;
const FILE_PATTERN =
    /\b(?:enoent|eacces|eperm|enospc|eisdir|eexist|no such file|file not found|path not found|disk full|cannot open file|read-only file)\b/iu;

function extractRawText(error: unknown): string {
    if (typeof error === 'string') return error;
    if (error instanceof Error) {
        const cause = error.cause ? ` ${extractRawText(error.cause)}` : '';
        return `${error.name} ${error.message}${cause}`;
    }
    if (error && typeof error === 'object') {
        const record = error as Record<string, unknown>;
        const parts = [
            record.code,
            record.status,
            record.name,
            record.message,
            record.error,
        ].filter((v) => typeof v === 'string' || typeof v === 'number');
        return parts.join(' ');
    }
    return '';
}

export function classifyErrorCategory(error: unknown): UserErrorCategory {
    const raw = extractRawText(error);
    if (!raw) return 'action';
    if (AUTH_PATTERN.test(raw)) return 'auth';
    if (NETWORK_PATTERN.test(raw)) return 'network';
    if (SERVICE_PATTERN.test(raw)) return 'service';
    if (FILE_PATTERN.test(raw)) return 'file';
    if (FORMAT_PATTERN.test(raw)) return 'format';
    return 'action';
}

export function mapErrorToUserCategory(
    error: unknown,
    overrides?: Partial<Record<UserErrorCategory, string>>
): UserErrorPresentation {
    const category = classifyErrorCategory(error);
    const custom = overrides?.[category]?.trim();
    return {
        category,
        message: custom || t(CATEGORY_KEYS[category]),
    };
}
