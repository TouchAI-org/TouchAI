// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import equal from 'fast-deep-equal';
import { z } from 'zod';

import type { MiniappInstalledApp } from '@/modules/miniapps/management.io';
import { MINIAPP_MODES } from '@/modules/miniapps/manifest';
import { createMiniappParameterResolver } from '@/modules/miniapps/parameters';
import { miniapps } from '@/platform/native/miniapps';
import { MiniappContractError } from '@/types/miniapp/errors';
import { copyBoundedJson, copyJsonObject, freezeJson } from '@/types/miniapp/json';

const uuid = z.string().uuid();
const presetSchema = z
    .object({
        id: uuid,
        name: z
            .string()
            .min(1)
            .max(160)
            .refine((value) => value.trim() === value),
        entryId: z.string().min(1).max(96),
        mode: z.enum(MINIAPP_MODES),
        arguments: z.unknown(),
        fixedBindings: z.unknown(),
    })
    .strict();
const snapshotSchema = z
    .object({
        appId: uuid,
        revisionId: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
        record: z
            .object({
                formatVersion: z.literal(1),
                generation: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
                presets: z.array(presetSchema).max(32),
            })
            .strict(),
        unavailableIds: z.array(uuid).max(32),
    })
    .strict();

function invalid(): never {
    throw new MiniappContractError('INVALID_SNAPSHOT');
}
function validate(value: unknown, app: MiniappInstalledApp) {
    const parsed = snapshotSchema.safeParse(copyBoundedJson(value, 'INVALID_SNAPSHOT'));
    if (!parsed.success) invalid();
    const list = parsed.data;
    if (
        list.appId !== app.record.appId ||
        list.revisionId !== app.record.activeRevision ||
        (list.record.generation === 0 && list.record.presets.length !== 0) ||
        new Set(list.record.presets.map((p) => p.id)).size !== list.record.presets.length ||
        new Set(list.record.presets.map((p) => JSON.stringify([p.entryId, p.mode, p.name])))
            .size !== list.record.presets.length ||
        new Set(list.unavailableIds).size !== list.unavailableIds.length ||
        list.unavailableIds.some((id) => !list.record.presets.some((p) => p.id === id))
    )
        invalid();
    const presets = list.record.presets.map((preset) => {
        const argumentsValue = copyJsonObject(preset.arguments, 'INVALID_SNAPSHOT');
        const fixedBindings = copyJsonObject(preset.fixedBindings, 'INVALID_SNAPSHOT');
        let unavailable = false;
        try {
            const entry = app.package.manifest.contributes.entries.find(
                (entry) => entry.id === preset.entryId
            );
            if (!entry?.modes[preset.mode]) throw new MiniappContractError('MODE_UNSUPPORTED');
            createMiniappParameterResolver(
                entry.parameters ?? {
                    schema: { type: 'object', properties: {}, additionalProperties: false },
                }
            )(argumentsValue, fixedBindings);
        } catch {
            unavailable = true;
        }
        if (unavailable !== list.unavailableIds.includes(preset.id)) invalid();
        return { ...preset, arguments: argumentsValue, fixedBindings };
    });
    return freezeJson({ ...list, record: { ...list.record, presets } });
}
export type MiniappPresetSnapshot = ReturnType<typeof validate>;
export type MiniappPreset = MiniappPresetSnapshot['record']['presets'][number];
export type MiniappPresetInput = Omit<MiniappPreset, 'id'> & { id?: string };
export const miniappPresets = {
    async list(app: MiniappInstalledApp) {
        return validate(
            await miniapps.listPresets(app.record.appId, app.record.activeRevision),
            app
        );
    },
    async save(
        app: MiniappInstalledApp,
        current: MiniappPresetSnapshot,
        input: MiniappPresetInput
    ) {
        validate(current, app);
        const next = validate(
            await miniapps.savePreset({
                appId: app.record.appId,
                revisionId: app.record.activeRevision,
                expectedGeneration: current.record.generation,
                presetId: input.id,
                name: input.name,
                entryId: input.entryId,
                mode: input.mode,
                arguments: input.arguments,
                fixedBindings: input.fixedBindings,
            }),
            app
        );
        const saved = next.record.presets.find((preset) =>
            input.id
                ? preset.id === input.id
                : !current.record.presets.some((previous) => previous.id === preset.id)
        );
        if (
            next.record.generation !== current.record.generation + 1 ||
            !saved ||
            next.unavailableIds.includes(saved.id) ||
            next.record.presets.length !== current.record.presets.length + (input.id ? 0 : 1) ||
            !equal(saved, { ...input, id: saved.id }) ||
            current.record.presets.some(
                (previous) =>
                    previous.id !== saved.id &&
                    !equal(
                        previous,
                        next.record.presets.find((p) => p.id === previous.id)
                    )
            )
        )
            invalid();
        return next;
    },
};
