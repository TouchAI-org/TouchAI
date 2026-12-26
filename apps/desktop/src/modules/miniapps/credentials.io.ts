// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import { z } from 'zod';

import type { MiniappInstalledApp } from '@/modules/miniapps/management.io';
import { miniapps } from '@/platform/native/miniapps';
import { MiniappContractError } from '@/types/miniapp/errors';
import { copyBoundedJson, freezeJson } from '@/types/miniapp/json';

const schema = z
    .object({
        appId: z.string().uuid(),
        revisionId: z.string(),
        generation: z.number().int().positive(),
        credentials: z
            .array(z.object({ origin: z.string(), version: z.string().uuid().nullable() }).strict())
            .max(16),
    })
    .strict();
function invalid(): never {
    throw new MiniappContractError('INVALID_SNAPSHOT');
}
function validate(value: unknown, app: MiniappInstalledApp) {
    const parsed = schema.safeParse(copyBoundedJson(value, 'INVALID_SNAPSHOT'));
    if (!parsed.success) invalid();
    const result = parsed.data;
    const origins = app.package.manifest.network?.origins ?? [];
    if (
        result.appId !== app.record.appId ||
        result.revisionId !== app.record.activeRevision ||
        result.generation !== app.record.generation ||
        result.credentials.length !== origins.length ||
        result.credentials.some((item) => !origins.includes(item.origin)) ||
        new Set(result.credentials.map((item) => item.origin)).size !== origins.length
    )
        invalid();
    return freezeJson(result);
}
export type MiniappCredentialSnapshot = ReturnType<typeof validate>;
export const miniappCredentials = {
    async list(app: MiniappInstalledApp) {
        return validate(
            await miniapps.listCredentials(app.record.appId, app.record.generation),
            app
        );
    },
    async save(
        app: MiniappInstalledApp,
        current: MiniappCredentialSnapshot,
        origin: string,
        token: string | null
    ) {
        validate(current, app);
        const previous = current.credentials.find((item) => item.origin === origin);
        if (
            !previous ||
            (token !== null && (token.length > 2048 || !/^[A-Za-z0-9._~+/-]+=*$/u.test(token)))
        )
            throw new MiniappContractError('INVALID_PARAMS');
        const next = validate(
            await miniapps.saveCredential({
                appId: app.record.appId,
                revisionId: app.record.activeRevision,
                expectedGeneration: app.record.generation,
                origin,
                expectedVersion: previous.version,
                token,
            }),
            app
        );
        const changed = next.credentials.find((item) => item.origin === origin);
        if (
            !changed ||
            (token === null
                ? changed.version !== null
                : changed.version === null || changed.version === previous.version) ||
            current.credentials.some(
                (item) =>
                    item.origin !== origin &&
                    next.credentials.find((other) => other.origin === item.origin)?.version !==
                        item.version
            )
        )
            invalid();
        return next;
    },
};
