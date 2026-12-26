// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import { valid, validRange } from 'semver';
import { z } from 'zod';

import { createMiniappParameterResolver } from '@/modules/miniapps/parameters';
import { MiniappContractError } from '@/types/miniapp/errors';
import {
    copyBoundedJson,
    type DeepReadonly,
    freezeJson,
    hasControlCharacters,
    isSafeKey,
} from '@/types/miniapp/json';

export const MINIAPP_MODES = ['desktop_widget', 'standalone_tool', 'conversation_app'] as const;
export type MiniappMode = (typeof MINIAPP_MODES)[number];
export const MINIAPP_PERMISSIONS = [
    'storage:instance',
    'storage:app',
    'conversation:result',
    'network:request',
    'monitors:run',
    'files:read',
    'files:export',
    'notifications:send',
    'ai:request',
    'surface:open',
    'configuration:read',
] as const;
export type MiniappPermission = (typeof MINIAPP_PERMISSIONS)[number];

const id = z
    .string()
    .min(1)
    .max(96)
    .regex(/^[a-z0-9]+(?:[._-][a-z0-9]+)*$/u);
const title = z
    .string()
    .min(1)
    .max(160)
    .refine((value) => value.trim() === value);
const mode = z.enum(MINIAPP_MODES);
const version = z
    .string()
    .min(1)
    .max(128)
    .refine((value) => valid(value) === value);
const range = z
    .string()
    .min(1)
    .max(128)
    .refine((value) => validRange(value) !== null);
const dependencies = z.record(id, range).refine((value) => Object.keys(value).length <= 32);
const entryPath = z.string().min(1).max(240);
const networkOrigin = z
    .string()
    .min(1)
    .max(253)
    .refine((value) => {
        try {
            const url = new URL(value);
            const labels = url.hostname.split('.');
            return (
                url.protocol === 'https:' &&
                !url.username &&
                !url.password &&
                !url.port &&
                url.origin === value &&
                labels.length >= 2 &&
                labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(label)) &&
                /^[a-z][a-z0-9-]*[a-z0-9]$/u.test(labels[labels.length - 1] ?? '') &&
                !['local', 'localhost', 'internal', 'invalid', 'test', 'example', 'onion'].includes(
                    labels[labels.length - 1] ?? ''
                ) &&
                !url.hostname.endsWith('.home.arpa')
            );
        } catch {
            return false;
        }
    });
const ordinarySurface = z
    .object({
        entry: entryPath,
        instancePolicy: z.enum(['reuse', 'multiple']),
    })
    .strict();
const widgetSurface = ordinarySurface
    .extend({
        sizePresets: z
            .array(z.enum(['square-small', 'square-medium']))
            .min(1)
            .max(2),
    })
    .strict();
const conversationSurface = z
    .object({
        entry: entryPath,
        instancePolicy: z.literal('per_invocation'),
    })
    .strict();

const monitor = z
    .object({
        urlParameter: z.string().min(1).max(128),
        intervalSeconds: z.number().int().min(60).max(86400),
        alert: z
            .object({
                pointer: z
                    .string()
                    .max(256)
                    .refine(
                        (value) =>
                            (value === '' || value.startsWith('/')) && !/~(?![01])/u.test(value)
                    ),
                operator: z.enum(['eq', 'gte', 'lte']),
                parameter: z.string().min(1).max(128),
                message: z
                    .string()
                    .min(1)
                    .max(160)
                    .refine((value) => !hasControlCharacters(value)),
            })
            .strict()
            .optional(),
    })
    .strict();

const manifestSchema = z
    .object({
        manifestVersion: z.literal(1),
        id,
        name: title,
        version,
        hostApi: range,
        runtime: z.object({ kind: z.literal('html') }).strict(),
        requires: dependencies.default({}),
        optional: dependencies.default({}),
        permissions: z.array(z.enum(MINIAPP_PERMISSIONS)).max(32).default([]),
        network: z
            .object({ origins: z.array(networkOrigin).min(1).max(16) })
            .strict()
            .optional(),
        data: z.object({ schemaVersion: z.number().int().min(1).max(2147483647) }).strict(),
        extensions: z.record(z.string(), z.unknown()).optional(),
        contributes: z
            .object({
                settings: z
                    .object({
                        schema: z.record(z.string(), z.unknown()),
                        defaults: z.record(z.string(), z.unknown()).optional(),
                    })
                    .strict()
                    .optional(),
                entries: z
                    .array(
                        z
                            .object({
                                id,
                                title,
                                defaultMode: mode,
                                modes: z
                                    .object({
                                        desktop_widget: widgetSurface.optional(),
                                        standalone_tool: ordinarySurface.optional(),
                                        conversation_app: conversationSurface.optional(),
                                    })
                                    .strict(),
                                parameters: z
                                    .object({
                                        schema: z.record(z.string(), z.unknown()),
                                        defaults: z.record(z.string(), z.unknown()).optional(),
                                    })
                                    .strict()
                                    .optional(),
                                monitor: monitor.optional(),
                            })
                            .strict()
                    )
                    .min(1)
                    .max(32),
                search: z
                    .array(
                        z
                            .object({
                                id,
                                entryId: id,
                                mode,
                                keywords: z.array(z.string().min(1).max(100)).max(32),
                                accepts: z
                                    .array(z.enum(['text', 'file', 'image']))
                                    .max(3)
                                    .default([]),
                            })
                            .strict()
                    )
                    .max(64)
                    .default([]),
            })
            .strict(),
    })
    .strict();

export type MiniappManifest = DeepReadonly<z.infer<typeof manifestSchema>>;

function invalid(path: string, reason: string): never {
    throw new MiniappContractError('INVALID_MANIFEST', [{ path, reason }]);
}

/** Lexical package paths only. The native asset layer must separately enforce real-path containment. */
function validatePackagePath(path: unknown): asserts path is string {
    if (
        typeof path !== 'string' ||
        !path.length ||
        path.length > 240 ||
        path !== path.normalize('NFC') ||
        /[\\:%?#<>"|*]/u.test(path) ||
        hasControlCharacters(path)
    ) {
        invalid('', 'invalid-resource-path');
    }
    for (const segment of path.split('/')) {
        if (
            !segment ||
            segment === '.' ||
            segment === '..' ||
            /[. ]$/u.test(segment) ||
            /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/iu.test(segment)
        ) {
            invalid('', 'invalid-resource-path');
        }
    }
}

function requireUnique(values: readonly string[], path: string) {
    if (new Set(values).size !== values.length) invalid(path, 'duplicate-value');
}

export function parseMiniappManifest(source: unknown, files: readonly string[]): MiniappManifest {
    const input = copyBoundedJson(source, 'INVALID_MANIFEST');
    const result = manifestSchema.safeParse(input);
    if (!result.success) {
        throw new MiniappContractError(
            'INVALID_MANIFEST',
            result.error.issues.slice(0, 32).map((issue) => ({
                path: issue.path.map(String).join('.'),
                reason: issue.code,
            }))
        );
    }
    const manifest = result.data;
    if (manifest.contributes.settings)
        createMiniappParameterResolver(manifest.contributes.settings);
    if (manifest.extensions) {
        const names = Object.keys(manifest.extensions);
        if (
            names.length > 16 ||
            new TextEncoder().encode(JSON.stringify(manifest.extensions)).byteLength > 16384 ||
            names.some(
                (name) =>
                    !/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*){2,}$/u.test(name) ||
                    /^(?:org\.touch-?ai|com\.touch-?ai|touchai)(?:\.|$)/u.test(name)
            )
        )
            invalid('extensions', 'invalid-or-excessive-extension-metadata');
    }
    if (!Array.isArray(files) || files.length > 1000) invalid('', 'invalid-resource-inventory');
    for (const file of files) validatePackagePath(file);
    requireUnique(
        files.map((file) => file.toLowerCase()),
        'files'
    );
    const inventory = new Set(files);
    requireUnique(manifest.permissions, 'permissions');
    if (manifest.network) {
        requireUnique(manifest.network.origins, 'network.origins');
        if (!manifest.permissions.includes('network:request'))
            invalid('network', 'missing-network-permission');
    }
    requireUnique(
        manifest.contributes.entries.map((entry) => entry.id),
        'contributes.entries'
    );
    requireUnique(
        manifest.contributes.search.map((entry) => entry.id),
        'contributes.search'
    );
    for (const dependency of Object.keys(manifest.requires)) {
        if (
            !isSafeKey(dependency) ||
            Object.prototype.hasOwnProperty.call(manifest.optional, dependency)
        )
            invalid('requires', 'ambiguous-dependency');
    }
    for (const entry of manifest.contributes.entries) {
        if (!entry.modes[entry.defaultMode]) invalid(entry.id, 'unregistered-default-mode');
        for (const surface of Object.values(entry.modes)) {
            validatePackagePath(surface.entry);
            if (!/\.html?$/iu.test(surface.entry) || !inventory.has(surface.entry))
                invalid(entry.id, 'missing-html-entry');
        }
        if (entry.modes.desktop_widget)
            requireUnique(entry.modes.desktop_widget.sizePresets, entry.id);
        if (entry.parameters) createMiniappParameterResolver(entry.parameters);
        if (entry.monitor) {
            const properties = entry.parameters?.schema.properties as
                | Record<string, { type?: string }>
                | undefined;
            const alert = entry.monitor.alert;
            const kind = alert ? properties?.[alert.parameter]?.type : undefined;
            if (
                !manifest.network ||
                !manifest.permissions.includes('network:request') ||
                !manifest.permissions.includes('monitors:run') ||
                properties?.[entry.monitor.urlParameter]?.type !== 'string' ||
                (alert &&
                    (!manifest.permissions.includes('notifications:send') ||
                        !['string', 'number', 'integer', 'boolean'].includes(kind ?? '') ||
                        (alert.operator !== 'eq' && !['number', 'integer'].includes(kind ?? ''))))
            )
                invalid(entry.id, 'invalid-monitor');
        }
    }
    for (const contribution of manifest.contributes.search) {
        const entry = manifest.contributes.entries.find((item) => item.id === contribution.entryId);
        if (!entry?.modes[contribution.mode])
            invalid(contribution.id, 'unregistered-search-target');
        requireUnique(contribution.accepts, contribution.id);
    }
    return freezeJson(manifest);
}
