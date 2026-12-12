export type MergedSpecTiming = {
    file: string;
    durationMs: number;
    passed: number;
    failed: number;
    skipped: number;
};

export type MergedTimings = {
    shard: string;
    durationMs: number;
    specs: MergedSpecTiming[];
};

export function mergeWorkerTimings(target: string): MergedTimings | null;
