// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import equal from 'fast-deep-equal';
import { z } from 'zod';

import { MiniappContractError } from '@/types/miniapp/errors';
import { copyBoundedJson, copyJsonObject, freezeJson } from '@/types/miniapp/json';

const referenceSchema = z
    .object({
        formatVersion: z.literal(1),
        appId: z.string().uuid(),
        revisionId: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
        instanceId: z.string().uuid(),
        entryId: z.string().min(1).max(96),
        mode: z.literal('conversation_app'),
        invocationId: z.string().uuid(),
        conversationId: z.string().min(1).max(128),
        checkpointId: z.string().uuid(),
        title: z.string().min(1).max(160),
        parameters: z.unknown(),
        fixedBindings: z.unknown(),
        schemaVersion: z.number().int().min(1).max(2147483647),
    })
    .strict();

export function parseMiniappReference(value: unknown) {
    const parsed = referenceSchema.safeParse(copyBoundedJson(value, 'INVALID_SNAPSHOT'));
    if (!parsed.success) throw new MiniappContractError('INVALID_SNAPSHOT');
    const parameters = copyJsonObject(parsed.data.parameters, 'INVALID_SNAPSHOT');
    const fixedBindings = copyJsonObject(parsed.data.fixedBindings, 'INVALID_SNAPSHOT');
    if (
        Object.entries(fixedBindings).some(
            ([key, value]) =>
                !Object.prototype.hasOwnProperty.call(parameters, key) ||
                !equal(parameters[key], value)
        )
    )
        throw new MiniappContractError('INVALID_SNAPSHOT');
    return freezeJson({ ...parsed.data, parameters, fixedBindings });
}

export type MiniappReference = ReturnType<typeof parseMiniappReference>;
export interface MiniappHistoryPart {
    readonly id: string;
    readonly type: 'miniapp';
    readonly partId: number;
    readonly summary: string;
    readonly reference: MiniappReference | null;
}

export function readMiniappHistoryPart(part: {
    id: number;
    content: string;
    data: string;
}): MiniappHistoryPart {
    let reference: MiniappReference | null = null;
    try {
        if (part.data.length <= 262144) reference = parseMiniappReference(JSON.parse(part.data));
    } catch {
        // Unknown/imported references remain readable and have no execution action.
    }
    return {
        id: `miniapp-${part.id}`,
        type: 'miniapp',
        partId: part.id,
        summary: part.content.slice(0, 4096),
        reference,
    };
}
