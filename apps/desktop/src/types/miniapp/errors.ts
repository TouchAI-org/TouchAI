// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

export type MiniappErrorCode =
    | 'INVALID_DOCUMENT'
    | 'INVALID_MANIFEST'
    | 'INVALID_SCHEMA'
    | 'INVALID_PARAMS'
    | 'INVALID_SNAPSHOT'
    | 'FIXED_PARAM'
    | 'MODE_UNSUPPORTED'
    | 'MONITOR_UNAVAILABLE'
    | 'INCOMPATIBLE_API'
    | 'APP_UNAVAILABLE'
    | 'STALE_RESULT';

export interface MiniappValidationIssue {
    readonly path: string;
    readonly reason: string;
}

export class MiniappContractError extends Error {
    constructor(
        readonly code: MiniappErrorCode,
        readonly issues: readonly MiniappValidationIssue[] = []
    ) {
        super(code);
        this.name = 'MiniappContractError';
    }
}
