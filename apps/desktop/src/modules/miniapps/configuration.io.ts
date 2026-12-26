// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import equal from 'fast-deep-equal';
import { z } from 'zod';

import type { MiniappInstalledApp } from '@/modules/miniapps/management.io';
import { createMiniappParameterResolver } from '@/modules/miniapps/parameters';
import { miniapps } from '@/platform/native/miniapps';
import { MiniappContractError } from '@/types/miniapp/errors';
import { copyBoundedJson, copyJsonObject, freezeJson } from '@/types/miniapp/json';

const snapshotSchema = z
    .object({
        appId: z.string().uuid(),
        revisionId: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
        schemaDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
        generation: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
        overrides: z.record(z.string(), z.unknown()),
        value: z.record(z.string(), z.unknown()).nullable(),
    })
    .strict();

function validate(value: unknown, app: MiniappInstalledApp) {
    const result = snapshotSchema.safeParse(copyBoundedJson(value, 'INVALID_SNAPSHOT'));
    const specification = app.package.manifest.contributes.settings;
    if (
        !result.success ||
        !specification ||
        result.data.appId !== app.record.appId ||
        result.data.revisionId !== app.record.activeRevision
    )
        throw new MiniappContractError('INVALID_SNAPSHOT');
    const snapshot = result.data;
    // Validate partial overrides separately so an incomplete new default can be edited.
    try {
        createMiniappParameterResolver({
            schema: specification.schema,
            defaults: snapshot.overrides,
        });
        let effective;
        try {
            effective = createMiniappParameterResolver(specification)(snapshot.overrides);
        } catch (error) {
            if (!(error instanceof MiniappContractError) || error.code !== 'INVALID_PARAMS')
                throw error;
            effective = null;
        }
        if (!equal(effective, snapshot.value)) throw new Error('mismatched effective value');
    } catch {
        throw new MiniappContractError('INVALID_SNAPSHOT');
    }
    return freezeJson(snapshot);
}

export type MiniappConfigurationSnapshot = ReturnType<typeof validate>;
export const miniappConfiguration = {
    async read(app: MiniappInstalledApp) {
        return validate(
            await miniapps.readConfiguration(app.record.appId, app.record.activeRevision),
            app
        );
    },
    async save(app: MiniappInstalledApp, current: MiniappConfigurationSnapshot, input: unknown) {
        validate(current, app);
        const overrides = copyJsonObject(input, 'INVALID_PARAMS');
        createMiniappParameterResolver(app.package.manifest.contributes.settings!)(overrides);
        const next = validate(
            await miniapps.saveConfiguration({
                appId: app.record.appId,
                revisionId: app.record.activeRevision,
                schemaDigest: current.schemaDigest,
                expectedGeneration: current.generation,
                overrides,
            }),
            app
        );
        if (
            next.schemaDigest !== current.schemaDigest ||
            next.generation !== current.generation + 1 ||
            !equal(next.overrides, overrides)
        )
            throw new MiniappContractError('INVALID_SNAPSHOT');
        return next;
    },
};
