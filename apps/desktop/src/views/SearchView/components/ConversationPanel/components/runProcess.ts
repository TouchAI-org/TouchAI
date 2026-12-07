// Copyright (c) 2026. 千诚. Licensed under GPL v3

export type { AssistantRunSplit } from '@/app/api/agent/history';
export { hasRunActivity, splitAssistantRun } from '@/app/api/agent/history';

interface RunTimingPart {
    type: string;
    startedAt?: number;
    endedAt?: number;
    toolCall?: { startedAt?: number; durationMs?: number };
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
