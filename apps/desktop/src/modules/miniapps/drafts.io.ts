// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import equal from 'fast-deep-equal';
import { z } from 'zod';

import {
    type MiniappInstalledApp,
    validateMiniappInstallation,
} from '@/modules/miniapps/management.io';
import type { MiniappMode } from '@/modules/miniapps/manifest';
import { parseMiniappManifest } from '@/modules/miniapps/manifest';
import { nativeMiniappPackageSchema } from '@/modules/miniapps/native.io';
import { createMiniappParameterResolver } from '@/modules/miniapps/parameters';
import { miniappAttachmentSchema } from '@/modules/miniapps/runtime.io';
import { miniapps } from '@/platform/native/miniapps';
import { MiniappContractError } from '@/types/miniapp/errors';
import { freezeJson } from '@/types/miniapp/json';

const schema = z
    .object({
        draftId: z.string().uuid(),
        appId: z.string().uuid(),
        baseGeneration: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).nullable(),
        package: nativeMiniappPackageSchema,
        files: z.record(z.string().max(240), z.string().max(1024 * 1024)),
    })
    .strict();
function invalid(): never {
    throw new MiniappContractError('INVALID_SNAPSHOT');
}
function parseDraft(raw: unknown, expectedId?: string) {
    const value = schema.safeParse(raw);
    if (!value.success) invalid();
    const draft = value.data;
    const manifest = parseMiniappManifest(draft.package.manifest, draft.package.files);
    if (
        (expectedId && draft.draftId !== expectedId) ||
        draft.package.packagePath !==
            `draft-${draft.draftId}/revisions/${draft.package.digest.slice(7)}` ||
        Object.keys(draft.files).some((name) => !draft.package.files.includes(name))
    )
        invalid();
    return freezeJson({ ...draft, package: { ...draft.package, manifest } });
}
export type MiniappDraft = ReturnType<typeof parseDraft>;
const listSchema = z
    .object({
        drafts: z
            .array(
                z
                    .object({
                        draftId: z.string().uuid(),
                        appId: z.string().uuid(),
                        digest: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
                        name: z.string().min(1).max(160),
                        baseGeneration: z.number().int().positive().nullable(),
                    })
                    .strict()
            )
            .max(64),
        diagnostics: z
            .array(
                z.object({ packagePath: z.string().max(400), code: z.string().max(64) }).strict()
            )
            .max(64),
        truncated: z.boolean(),
    })
    .strict();
export type MiniappDrafts = z.infer<typeof listSchema>;
export const miniappDrafts = {
    async list() {
        const result = listSchema.safeParse(await miniapps.listDrafts());
        if (!result.success) invalid();
        return result.data;
    },
    async preview(
        draft: MiniappDraft,
        entryId: string,
        mode: MiniappMode,
        arguments_: unknown,
        fixedBindings: unknown,
        theme: unknown
    ) {
        const entry = draft.package.manifest.contributes.entries.find(
            (entry) => entry.id === entryId
        );
        if (!entry?.modes[mode]) throw new MiniappContractError('MODE_UNSUPPORTED');
        const parameters = createMiniappParameterResolver(
            entry.parameters ?? {
                schema: { type: 'object', properties: {}, additionalProperties: false },
            }
        )(arguments_, fixedBindings);
        const parsed = miniappAttachmentSchema.safeParse(
            await miniapps.previewDraft(
                {
                    draftId: draft.draftId,
                    digest: draft.package.digest,
                    entryId,
                    mode,
                    arguments: arguments_,
                    fixedBindings,
                },
                theme
            )
        );
        if (!parsed.success) invalid();
        const view = parsed.data;
        const expected = new URL(
            entry.modes[mode]!.entry.split('/').map(encodeURIComponent).join('/'),
            `https://miniapp-${view.nonce}.invalid/`
        );
        if (
            view.url !== expected.href ||
            view.instance.appId !== draft.appId ||
            view.instance.revisionId !== draft.package.digest ||
            view.instance.entryId !== entryId ||
            view.instance.mode !== mode ||
            !equal(view.instance.parameters, parameters) ||
            !equal(view.instance.fixedBindings, fixedBindings)
        )
            invalid();
        return freezeJson(view);
    },
    async read(id: string) {
        return parseDraft(await miniapps.readDraft(id), id);
    },
    async save(
        current: MiniappDraft | null,
        manifest: unknown,
        files: Readonly<Record<string, string | null>>
    ) {
        const next = parseDraft(
            await miniapps.saveDraft({
                ...(current
                    ? { draftId: current.draftId, expectedDigest: current.package.digest }
                    : {}),
                manifest,
                files,
            }),
            current?.draftId
        );
        if (
            current &&
            (next.appId !== current.appId || next.baseGeneration !== current.baseGeneration)
        )
            invalid();
        return next;
    },
    async edit(app: MiniappInstalledApp) {
        const draft = parseDraft(await miniapps.editApp(app.record.appId, app.record.generation));
        if (
            draft.appId !== app.record.appId ||
            draft.baseGeneration !== app.record.generation ||
            draft.package.digest !== app.record.activeRevision
        )
            invalid();
        return draft;
    },
    async publish(draft: MiniappDraft) {
        const installed = validateMiniappInstallation(
            await miniapps.publishDraft(draft.draftId, draft.package.digest)
        );
        if (
            installed.record.appId !== draft.appId ||
            installed.record.activeRevision !== draft.package.digest
        )
            invalid();
        return installed;
    },
};
