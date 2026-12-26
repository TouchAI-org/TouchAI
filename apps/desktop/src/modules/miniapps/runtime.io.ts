// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import equal from 'fast-deep-equal';
import { z } from 'zod';

import type { MiniappInstalledApp } from '@/modules/miniapps/management.io';
import { MINIAPP_MODES, type MiniappMode } from '@/modules/miniapps/manifest';
import { createMiniappParameterResolver } from '@/modules/miniapps/parameters';
import { miniapps, type NativeMiniappSelectedFile } from '@/platform/native/miniapps';
import { miniappConfigurationChanged } from '@/platform/windows/miniapps';
import type { MiniappReference } from '@/types/miniapp/conversation';
import { MiniappContractError } from '@/types/miniapp/errors';
import { copyJsonObject, freezeJson } from '@/types/miniapp/json';
import { miniappThemeLocale } from '@/types/miniapp/locale';
import type { MiniappSearchInvocation } from '@/types/miniapp/search';

const integer = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
export const miniappAttachmentSchema = z
    .object({
        nonce: z.string().uuid(),
        url: z.string().url().max(2048),
        instance: z
            .object({
                formatVersion: z.literal(1),
                generation: integer,
                instanceId: z.string().uuid(),
                appId: z.string().uuid(),
                revisionId: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
                entryId: z.string().min(1).max(96),
                mode: z.enum(MINIAPP_MODES),
                parameters: z.unknown(),
                fixedBindings: z.unknown(),
                conversationId: z.string().max(128).nullable(),
                invocationId: z.string().uuid().nullable(),
                schemaVersion: z.number().int().min(1).max(2147483647),
                restore: z.boolean(),
                input: z
                    .object({
                        text: z.string().max(65536).optional(),
                        files: z
                            .array(
                                z
                                    .object({
                                        id: z.string().min(1).max(128),
                                        name: z.string().min(1).max(240),
                                        kind: z.enum(['file', 'image']),
                                        digest: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
                                        size: z
                                            .number()
                                            .int()
                                            .min(0)
                                            .max(1024 * 1024),
                                    })
                                    .strict()
                            )
                            .max(8),
                    })
                    .strict()
                    .nullable()
                    .optional(),
            })
            .strict(),
    })
    .strict();
const attachment = miniappAttachmentSchema;
function invalid(): never {
    throw new MiniappContractError('INVALID_SNAPSHOT');
}
export type MiniappAttachment = Awaited<ReturnType<typeof miniappRuntime.attach>>;

export const miniappRuntime = {
    async subscribeConfiguration(
        view: { readonly nonce: string },
        listener: (message: unknown) => void
    ) {
        return miniappConfigurationChanged.on((message) => {
            if (
                message.nonce === view.nonce &&
                /^sha256:[a-f0-9]{64}$/u.test(message.schemaDigest) &&
                Number.isSafeInteger(message.generation) &&
                message.generation > 0
            )
                listener({ channel: 'touchai-miniapp', type: 'configuration-changed', ...message });
        });
    },
    updateTheme: miniapps.updateTheme,
    async attachConversation(partId: number, reference: MiniappReference, theme: unknown) {
        if (!Number.isSafeInteger(partId) || partId < 1)
            throw new MiniappContractError('INVALID_PARAMS');
        const parsed = attachment.safeParse(await miniapps.attachConversation(partId, theme));
        if (!parsed.success) invalid();
        const view = parsed.data;
        const url = new URL(view.url);
        if (
            url.origin !== `https://miniapp-${view.nonce}.invalid` ||
            url.username ||
            url.password ||
            url.search ||
            url.hash ||
            !equal(view.instance.parameters, reference.parameters) ||
            !equal(view.instance.fixedBindings, reference.fixedBindings) ||
            view.instance.instanceId !== reference.instanceId ||
            view.instance.appId !== reference.appId ||
            view.instance.revisionId !== reference.revisionId ||
            view.instance.entryId !== reference.entryId ||
            view.instance.mode !== 'conversation_app' ||
            view.instance.conversationId !== reference.conversationId ||
            view.instance.invocationId !== reference.invocationId ||
            view.instance.schemaVersion !== reference.schemaVersion
        )
            invalid();
        return freezeJson({
            ...view,
            instance: {
                ...view.instance,
                parameters: copyJsonObject(view.instance.parameters, 'INVALID_SNAPSHOT'),
                fixedBindings: copyJsonObject(view.instance.fixedBindings, 'INVALID_SNAPSHOT'),
            },
        });
    },
    async status() {
        const result = z
            .object({ available: z.boolean(), code: z.string().max(64).nullable() })
            .strict()
            .safeParse(await miniapps.runtimeStatus());
        if (!result.success) invalid();
        return result.data;
    },
    async attach(
        app: MiniappInstalledApp,
        entryId: string,
        mode: MiniappMode,
        arguments_: unknown,
        fixedBindings: unknown,
        theme: unknown
    ) {
        const entry = app.package.manifest.contributes.entries.find((item) => item.id === entryId);
        if (!entry?.modes[mode]) throw new MiniappContractError('MODE_UNSUPPORTED');
        const resolver = createMiniappParameterResolver(
            entry.parameters ?? {
                schema: { type: 'object', properties: {}, additionalProperties: false },
            }
        );
        const parameters = resolver(arguments_, fixedBindings);
        const parsed = attachment.safeParse(
            await miniapps.attach(
                {
                    appId: app.record.appId,
                    revisionId: app.record.activeRevision,
                    entryId,
                    mode,
                    arguments: arguments_,
                    fixedBindings,
                    forceNew: false,
                },
                theme
            )
        );
        if (!parsed.success) invalid();
        const value = parsed.data;
        const url = new URL(value.url);
        const expected = new URL(
            entry.modes[mode]!.entry.split('/').map(encodeURIComponent).join('/'),
            `https://miniapp-${value.nonce}.invalid/`
        );
        if (
            url.href !== expected.href ||
            value.instance.appId !== app.record.appId ||
            value.instance.revisionId !== app.record.activeRevision ||
            value.instance.entryId !== entryId ||
            value.instance.mode !== mode ||
            value.instance.schemaVersion !== app.package.manifest.data.schemaVersion ||
            !equal(value.instance.parameters, parameters) ||
            !equal(value.instance.fixedBindings, fixedBindings)
        )
            invalid();
        return freezeJson({
            ...value,
            instance: {
                ...value.instance,
                parameters: copyJsonObject(value.instance.parameters, 'INVALID_SNAPSHOT'),
                fixedBindings: copyJsonObject(value.instance.fixedBindings, 'INVALID_SNAPSHOT'),
            },
        });
    },
    async request(view: { readonly nonce: string }, message: unknown) {
        const value = copyJsonObject(message, 'INVALID_PARAMS');
        if (
            value.channel !== 'touchai-miniapp' ||
            value.nonce !== view.nonce ||
            value.type !== 'request'
        )
            throw new MiniappContractError('INVALID_PARAMS');
        return miniapps.rpc(value);
    },
    async openWindow(
        app: MiniappInstalledApp,
        entryId: string,
        mode: MiniappMode,
        arguments_: unknown,
        fixedBindings: unknown,
        theme: unknown,
        activation?: {
            contributionId: string;
            input?: MiniappSearchInvocation['input'];
            selectedFiles?: readonly NativeMiniappSelectedFile[];
        }
    ) {
        const entry = app.package.manifest.contributes.entries.find((item) => item.id === entryId);
        if (!entry?.modes[mode] || mode === 'conversation_app')
            throw new MiniappContractError('MODE_UNSUPPORTED');
        const parameters = createMiniappParameterResolver(
            entry.parameters ?? {
                schema: { type: 'object', properties: {}, additionalProperties: false },
            }
        )(arguments_, fixedBindings);
        const parsed = attachment.shape.instance.safeParse(
            await miniapps.openWindow(
                {
                    appId: app.record.appId,
                    revisionId: app.record.activeRevision,
                    entryId,
                    mode,
                    arguments: arguments_,
                    fixedBindings,
                    forceNew: false,
                    ...(activation
                        ? { contributionId: activation.contributionId, input: activation.input }
                        : {}),
                },
                theme,
                miniappThemeLocale(theme),
                activation?.selectedFiles
            )
        );
        if (
            !parsed.success ||
            parsed.data.appId !== app.record.appId ||
            parsed.data.revisionId !== app.record.activeRevision ||
            parsed.data.entryId !== entryId ||
            parsed.data.mode !== mode ||
            !equal(parsed.data.parameters, parameters) ||
            !equal(parsed.data.fixedBindings, fixedBindings) ||
            !equal(
                parsed.data.input
                    ? {
                          ...parsed.data.input,
                          files: parsed.data.input.files.map(({ id, name, kind }) => ({
                              id,
                              name,
                              kind,
                          })),
                      }
                    : null,
                activation?.input ?? null
            )
        )
            invalid();
        return freezeJson(parsed.data);
    },
    detach: miniapps.detach,
} as const;
