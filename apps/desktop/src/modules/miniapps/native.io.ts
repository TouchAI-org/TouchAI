// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import equal from 'fast-deep-equal';
import { z } from 'zod';

import {
    MINIAPP_MODES,
    type MiniappManifest,
    type MiniappMode,
    parseMiniappManifest,
} from '@/modules/miniapps/manifest';
import { createMiniappParameterResolver } from '@/modules/miniapps/parameters';
import { miniapps } from '@/platform/native/miniapps';
import { MiniappContractError } from '@/types/miniapp/errors';
import { copyJsonObject, type DeepReadonly, freezeJson } from '@/types/miniapp/json';

const preparedSchema = z
    .object({
        digest: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
        entry: z.string().min(1).max(240),
        html: z
            .string()
            .min(1)
            .max(1024 * 1024),
        parameters: z.unknown(),
        fixedKeys: z.array(z.string().min(1).max(128)).max(128),
    })
    .strict();

const packagePath = z.string().min(1).max(400);
export const nativeMiniappPackageSchema = z
    .object({
        packagePath,
        digest: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
        manifest: z.unknown(),
        files: z.array(z.string().min(1).max(240)).max(1000),
        totalBytes: z
            .number()
            .int()
            .min(0)
            .max(20 * 1024 * 1024),
    })
    .strict();
const responseSchema = z
    .object({
        packages: z.array(nativeMiniappPackageSchema).max(32),
        diagnostics: z
            .array(
                z
                    .object({
                        packagePath,
                        code: z.enum([
                            'PACKAGE_UNREADABLE',
                            'UNSAFE_PACKAGE',
                            'INVALID_MANIFEST',
                            'PACKAGE_LIMIT',
                            'SCAN_LIMIT',
                        ]),
                    })
                    .strict()
            )
            .max(512),
        truncated: z.boolean(),
    })
    .strict();

export const miniappPackages = {
    async importPackage(): Promise<MiniappPackage | null> {
        const response = await miniapps.importPackage();
        if (response === null) return null;
        const parsed = nativeMiniappPackageSchema.safeParse(response);
        if (!parsed.success) throw new MiniappContractError('INVALID_SNAPSHOT');
        return freezeJson({
            ...parsed.data,
            manifest: parseMiniappManifest(parsed.data.manifest, parsed.data.files),
        });
    },
    async inspect(): Promise<MiniappPackageInspection> {
        const parsed = responseSchema.safeParse(await miniapps.inspectPackages());
        if (!parsed.success) throw new MiniappContractError('INVALID_SNAPSHOT');
        const seen = new Set<string>();
        const diagnostics = [...parsed.data.diagnostics];
        const packages = parsed.data.packages.flatMap((candidate) => {
            if (seen.has(candidate.packagePath)) throw new MiniappContractError('INVALID_SNAPSHOT');
            seen.add(candidate.packagePath);
            try {
                return [
                    {
                        ...candidate,
                        manifest: parseMiniappManifest(candidate.manifest, candidate.files),
                    },
                ];
            } catch (error) {
                if (!(error instanceof MiniappContractError)) throw error;
                diagnostics.push({ packagePath: candidate.packagePath, code: 'INVALID_MANIFEST' });
                return [];
            }
        });
        return freezeJson({ packages, diagnostics, truncated: parsed.data.truncated });
    },
    async prepare(
        item: MiniappPackage,
        entryId: string,
        mode: MiniappMode,
        argumentsValue: unknown = {},
        fixedValue: unknown = {}
    ) {
        if (!MINIAPP_MODES.includes(mode)) throw new MiniappContractError('MODE_UNSUPPORTED');
        const entry = item.manifest.contributes.entries.find((entry) => entry.id === entryId);
        const surface = entry?.modes[mode];
        if (!entry || !surface) throw new MiniappContractError('MODE_UNSUPPORTED');
        const args = copyJsonObject(argumentsValue, 'INVALID_PARAMS');
        const fixed = copyJsonObject(fixedValue, 'INVALID_PARAMS');
        const resolve = createMiniappParameterResolver(
            entry.parameters ?? {
                schema: { type: 'object', properties: {}, additionalProperties: false },
            }
        );
        const expected = resolve(args, fixed);
        const response = preparedSchema.safeParse(
            await miniapps.prepareEntry({
                packagePath: item.packagePath,
                digest: item.digest,
                entryId,
                mode,
                arguments: args,
                fixedBindings: fixed,
            })
        );
        if (!response.success) throw new MiniappContractError('INVALID_SNAPSHOT');
        const prepared = response.data;
        const parameters = copyJsonObject(prepared.parameters, 'INVALID_SNAPSHOT');
        if (
            prepared.digest !== item.digest ||
            prepared.entry !== surface.entry ||
            !equal(parameters, expected) ||
            !equal(prepared.fixedKeys, Object.keys(fixed).sort()) ||
            new TextEncoder().encode(prepared.html).byteLength > 1024 * 1024
        ) {
            throw new MiniappContractError('INVALID_SNAPSHOT');
        }
        return freezeJson({ ...prepared, parameters });
    },
} as const;

type InspectionResponse = z.infer<typeof responseSchema>;
export type MiniappPackage = DeepReadonly<
    Omit<InspectionResponse['packages'][number], 'manifest'> & { manifest: MiniappManifest }
>;
export type MiniappPackageInspection = DeepReadonly<
    Omit<InspectionResponse, 'packages'> & { packages: MiniappPackage[] }
>;
