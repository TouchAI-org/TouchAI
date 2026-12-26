// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import { z } from 'zod';

import { parseMiniappReference } from '@/types/miniapp/conversation';
import { MiniappContractError } from '@/types/miniapp/errors';
import { freezeJson } from '@/types/miniapp/json';

export const miniappResultSchema = z
    .object({
        formatVersion: z.literal(1),
        submissionId: z.string().uuid(),
        checkpointId: z.string().uuid(),
        sequence: z.number().int().min(1).max(64),
        text: z
            .string()
            .min(1)
            .max(32768)
            .refine(
                (value) =>
                    value.trim().length > 0 &&
                    Array.from(value).length <= 16384 &&
                    new TextEncoder().encode(value).byteLength <= 32768 &&
                    !Array.from(value).some(
                        (c) =>
                            (c.charCodeAt(0) < 32 ||
                                (c.charCodeAt(0) >= 127 && c.charCodeAt(0) <= 159)) &&
                            !['\r', '\n', '\t'].includes(c)
                    )
            ),
    })
    .strict();

export function parseMiniappResultReceipt(value: unknown) {
    const parsed = z
        .object({ reference: z.unknown(), result: miniappResultSchema })
        .strict()
        .safeParse(value);
    if (!parsed.success) throw new MiniappContractError('INVALID_SNAPSHOT');
    const reference = parseMiniappReference(parsed.data.reference);
    if (parsed.data.result.checkpointId !== reference.checkpointId)
        throw new MiniappContractError('INVALID_SNAPSHOT');
    return freezeJson({ reference, result: parsed.data.result });
}

export type MiniappResultReceipt = ReturnType<typeof parseMiniappResultReceipt>;

export function parseMiniappResults(value: unknown) {
    const parsed = z
        .object({ reference: z.unknown(), results: z.array(miniappResultSchema).max(64) })
        .strict()
        .safeParse(value);
    if (!parsed.success) throw new MiniappContractError('INVALID_SNAPSHOT');
    const reference = parseMiniappReference(parsed.data.reference);
    if (
        new Set(parsed.data.results.map((result) => result.submissionId)).size !==
            parsed.data.results.length ||
        parsed.data.results.some(
            (result, i) =>
                result.checkpointId !== reference.checkpointId || result.sequence !== i + 1
        )
    )
        throw new MiniappContractError('INVALID_SNAPSHOT');
    return freezeJson({ reference, results: parsed.data.results });
}

export function miniappResultContent(receipt: MiniappResultReceipt) {
    return `${receipt.reference.title}\n${receipt.result.text}`;
}

/** A stored result marker is only presentation metadata, never runtime authority. */
export function isMiniappResultText(data: string): boolean {
    try {
        if (data.length > 8192) return false;
        const value: unknown = JSON.parse(data);
        return typeof value === 'object' && value !== null && 'miniappResult' in value;
    } catch {
        return false;
    }
}
