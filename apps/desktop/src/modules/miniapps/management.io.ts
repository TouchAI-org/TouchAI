// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import equal from 'fast-deep-equal';
import { z } from 'zod';

import { MINIAPP_PERMISSIONS, parseMiniappManifest } from '@/modules/miniapps/manifest';
import { nativeMiniappPackageSchema } from '@/modules/miniapps/native.io';
import { miniapps, type NativeMiniappInstallRequest } from '@/platform/native/miniapps';
import { MiniappContractError } from '@/types/miniapp/errors';
import { type DeepReadonly, freezeJson, hasControlCharacters } from '@/types/miniapp/json';

const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/u);
const grantsSchema = z
    .object({ revision: digest, permissions: z.array(z.enum(MINIAPP_PERMISSIONS)).max(32) })
    .strict();
const appSchema = z
    .object({
        record: z
            .object({
                formatVersion: z.literal(1),
                appId: z
                    .string()
                    .uuid()
                    .regex(/^[a-f0-9-]{14}4[a-f0-9-]{21}$/u),
                generation: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
                displayName: z
                    .string()
                    .min(1)
                    .max(160)
                    .refine((value) => value.trim() === value),
                enabled: z.boolean(),
                archived: z.boolean().default(false),
                activeRevision: digest,
                grants: grantsSchema,
                retainedGrants: z.array(grantsSchema).max(32).default([]),
            })
            .strict(),
        package: nativeMiniappPackageSchema,
        revisions: z
            .array(z.object({ digest, version: z.string().min(1).max(128) }).strict())
            .min(1)
            .max(32),
    })
    .strict();
const listSchema = z
    .object({
        apps: z.array(appSchema).max(64),
        diagnostics: z
            .array(
                z
                    .object({
                        packagePath: z.string().min(1).max(400),
                        code: z.string().min(1).max(64),
                    })
                    .strict()
            )
            .max(512),
        truncated: z.boolean(),
    })
    .strict();

function invalid(): never {
    throw new MiniappContractError('INVALID_SNAPSHOT');
}

export function validateMiniappInstallation(value: unknown) {
    const parsed = appSchema.safeParse(value);
    if (!parsed.success) invalid();
    const app = parsed.data;
    const manifest = parseMiniappManifest(app.package.manifest, app.package.files);
    const current = app.revisions.find((item) => item.digest === app.record.activeRevision);
    if (
        app.record.activeRevision !== app.package.digest ||
        (app.record.archived && app.record.enabled) ||
        app.record.grants.revision !== app.record.activeRevision ||
        (!app.record.enabled && app.record.grants.permissions.length > 0) ||
        (!app.record.enabled && app.record.retainedGrants.length > 0) ||
        new Set(app.record.retainedGrants.map((grant) => grant.revision)).size !==
            app.record.retainedGrants.length ||
        app.record.retainedGrants.some(
            (grant) =>
                grant.revision === app.record.activeRevision ||
                !app.revisions.some((revision) => revision.digest === grant.revision) ||
                new Set(grant.permissions).size !== grant.permissions.length
        ) ||
        new Set(app.record.grants.permissions).size !== app.record.grants.permissions.length ||
        app.record.grants.permissions.some(
            (permission) => !manifest.permissions.includes(permission)
        ) ||
        current?.version !== manifest.version ||
        new Set(app.revisions.map((item) => item.digest)).size !== app.revisions.length ||
        app.package.packagePath !==
            `${app.record.appId}/revisions/${app.record.activeRevision.slice(7)}`
    )
        invalid();
    return freezeJson({ ...app, package: { ...app.package, manifest } });
}

export type MiniappInstalledApp = DeepReadonly<ReturnType<typeof validateMiniappInstallation>>;
export type MiniappInstallations = DeepReadonly<
    Omit<z.infer<typeof listSchema>, 'apps'> & { apps: MiniappInstalledApp[] }
>;
type CurrentSelection = Pick<MiniappInstalledApp, 'record'>;

export function validateMiniappInstallations(value: unknown): MiniappInstallations {
    const parsed = listSchema.safeParse(value);
    if (!parsed.success) invalid();
    const apps = parsed.data.apps.map(validateMiniappInstallation);
    if (new Set(apps.map((item) => item.record.appId)).size !== apps.length) invalid();
    return freezeJson({ ...parsed.data, apps });
}

function updated(
    value: unknown,
    current: CurrentSelection,
    revision: string,
    archived = current.record.archived
) {
    const next = validateMiniappInstallation(value);
    if (
        next.record.appId !== current.record.appId ||
        next.record.generation !== current.record.generation + 1 ||
        next.record.archived !== archived ||
        next.record.activeRevision !== revision
    )
        invalid();
    return next;
}

export const miniappManagement = {
    async setArchived(current: CurrentSelection, archived: boolean) {
        const next = updated(
            await miniapps.setArchived({
                appId: current.record.appId,
                expectedGeneration: current.record.generation,
                archived,
            }),
            current,
            current.record.activeRevision,
            archived
        );
        if (
            next.record.archived !== archived ||
            next.record.enabled ||
            next.record.grants.permissions.length ||
            next.record.retainedGrants.length ||
            next.record.displayName !== current.record.displayName
        )
            invalid();
        return next;
    },
    async rename(current: CurrentSelection, displayName: string) {
        const next = updated(
            await miniapps.renameApp({
                appId: current.record.appId,
                expectedGeneration: current.record.generation,
                displayName,
            }),
            current,
            current.record.activeRevision
        );
        if (
            next.record.displayName !== displayName ||
            next.record.enabled !== current.record.enabled ||
            !equal(next.record.grants, current.record.grants) ||
            !equal(next.record.retainedGrants, current.record.retainedGrants)
        )
            invalid();
        return next;
    },
    async copy(current: MiniappInstalledApp) {
        const next = await miniappManagement.install(current.package);
        if (next.record.appId === current.record.appId) invalid();
        return next;
    },
    async export(current: CurrentSelection) {
        const exported = await miniapps.exportPackage({
            appId: current.record.appId,
            expectedGeneration: current.record.generation,
        });
        if (exported === null) return null;
        if (
            typeof exported !== 'string' ||
            hasControlCharacters(exported) ||
            !/^[^\\/]{1,240}\.miniapp$/iu.test(exported)
        )
            invalid();
        return exported;
    },
    async list(): Promise<MiniappInstallations> {
        return validateMiniappInstallations(await miniapps.listInstalled());
    },
    async catalog(): Promise<MiniappInstallations> {
        return validateMiniappInstallations(await miniapps.readCatalog());
    },
    async install(item: NativeMiniappInstallRequest) {
        const next = validateMiniappInstallation(
            await miniapps.installPackage({ packagePath: item.packagePath, digest: item.digest })
        );
        if (
            next.record.activeRevision !== item.digest ||
            next.record.generation !== 1 ||
            next.record.archived ||
            next.record.enabled
        )
            invalid();
        return next;
    },
    async setEnabled(
        current: CurrentSelection & Pick<MiniappInstalledApp, 'package'>,
        enabled: boolean
    ) {
        const permissions = enabled ? [...current.package.manifest.permissions].sort() : [];
        const next = updated(
            await miniapps.setEnabled({
                appId: current.record.appId,
                expectedGeneration: current.record.generation,
                enabled,
                permissions,
            }),
            current,
            current.record.activeRevision
        );
        if (
            next.record.enabled !== enabled ||
            JSON.stringify([...next.record.grants.permissions].sort()) !==
                JSON.stringify(permissions)
        )
            invalid();
        return next;
    },
    async update(current: CurrentSelection, item: NativeMiniappInstallRequest) {
        return updated(
            await miniapps.updatePackage({
                appId: current.record.appId,
                expectedGeneration: current.record.generation,
                packagePath: item.packagePath,
                digest: item.digest,
            }),
            current,
            item.digest
        );
    },
    async rollback(
        current: CurrentSelection & Pick<MiniappInstalledApp, 'revisions'>,
        revision: string
    ) {
        if (!current.revisions.some((item) => item.digest === revision))
            throw new MiniappContractError('STALE_RESULT');
        return updated(
            await miniapps.rollbackPackage({
                appId: current.record.appId,
                expectedGeneration: current.record.generation,
                revision,
            }),
            current,
            revision
        );
    },
} as const;
