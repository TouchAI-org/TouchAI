// Copyright (c) 2026. 千诚. Licensed under GPL v3

/**
 * Boundary between the work process and the final answer in one reply.
 *
 * Process parts are reasoning, tool calls, approvals and context compaction before
 * the answer. Content after the last process part stays outside the folded row.
 */
const RUN_PART_TYPES = new Set([
    'reasoning',
    'tool_call',
    'approval',
    'context_compaction',
    'user_message',
]);
const RUN_ACTIVITY_PART_TYPES = new Set(['reasoning', 'tool_call', 'user_message']);

interface RunTimingPart {
    type: string;
    startedAt?: number;
    endedAt?: number;
    toolCall?: { startedAt?: number; durationMs?: number };
}

export interface AssistantRunSplit<T> {
    /** Work-process parts inside the folded row, in chronological order. */
    run: T[];
    /** Answer content that remains visible outside the folded row. */
    tail: T[];
}

export function splitAssistantRun<T extends { type: string }>(
    parts: readonly T[]
): AssistantRunSplit<T> {
    let lastRunIndex = -1;
    for (let index = parts.length - 1; index >= 0; index -= 1) {
        if (RUN_PART_TYPES.has(parts[index]!.type)) {
            lastRunIndex = index;
            break;
        }
    }

    if (lastRunIndex < 0) {
        return { run: [], tail: parts.slice() };
    }

    return {
        run: parts.slice(0, lastRunIndex + 1),
        tail: parts.slice(lastRunIndex + 1),
    };
}

/** Fold reasoning, tools and in-turn steering; keep plain text and compaction as-is. */
export function hasRunActivity(parts: readonly { type: string }[]): boolean {
    return parts.some((part) => RUN_ACTIVITY_PART_TYPES.has(part.type));
}

function isValidTime(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * Reconstruct the wall-clock interval of the run from process parts.
 *
 * Reasoning carries start/end timestamps; tool calls carry a start and duration.
 * Use the earliest start and latest end so the result spans the whole run.
 */
export function measureRunTiming(parts: readonly RunTimingPart[]): {
    startedAt?: number;
    endedAt?: number;
} {
    let startedAt: number | undefined;
    let endedAt: number | undefined;

    const includeStart = (value: number | undefined) => {
        if (!isValidTime(value)) {
            return;
        }
        startedAt = startedAt === undefined || value < startedAt ? value : startedAt;
    };
    const includeEnd = (value: number | undefined) => {
        if (!isValidTime(value)) {
            return;
        }
        endedAt = endedAt === undefined || value > endedAt ? value : endedAt;
    };

    for (const part of parts) {
        if (part.type === 'reasoning') {
            includeStart(part.startedAt);
            includeEnd(part.endedAt);
            continue;
        }

        if (part.type !== 'tool_call' || !part.toolCall) {
            continue;
        }

        const { startedAt: toolStartedAt, durationMs } = part.toolCall;
        includeStart(toolStartedAt);
        if (isValidTime(toolStartedAt) && isValidTime(durationMs)) {
            includeEnd(toolStartedAt + durationMs);
        }
    }

    if (startedAt !== undefined && endedAt !== undefined && endedAt < startedAt) {
        endedAt = startedAt;
    }

    return { startedAt, endedAt };
}
