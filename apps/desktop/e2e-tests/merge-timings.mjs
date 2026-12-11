#!/usr/bin/env node

/**
 * Folds the per-worker timing files into the one file the workflow uploads.
 *
 * WDIO creates one reporter instance per worker, and they all run at the same time, so
 * each writes `<target>.<cid>.json` instead of racing on `<target>`. This runs after the
 * suite and combines them: durations and counts add up, and a spec listed by more than
 * one worker (a retry, or a shared spec) keeps its total.
 *
 * Usage: node merge-timings.mjs <target.json>
 */

import { readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const emptyResult = () => ({ durationMs: 0, passed: 0, failed: 0, skipped: 0 });

export function mergeWorkerTimings(target) {
    const directory = path.dirname(target);
    const base = path.basename(target);
    const parts = readdirSync(directory)
        .filter((name) => name.startsWith(`${base}.`) && name.endsWith('.json'))
        .sort();

    if (parts.length === 0) {
        return null;
    }

    const specs = new Map();
    let shard = '1/1';
    let durationMs = 0;

    for (const part of parts) {
        const data = JSON.parse(readFileSync(path.join(directory, part), 'utf8'));
        shard = data.shard ?? shard;
        durationMs += Number(data.durationMs) || 0;

        for (const spec of data.specs ?? []) {
            const file = String(spec.file ?? 'unknown');
            const result = specs.get(file) ?? emptyResult();
            result.durationMs += Number(spec.durationMs) || 0;
            result.passed += Number(spec.passed) || 0;
            result.failed += Number(spec.failed) || 0;
            result.skipped += Number(spec.skipped) || 0;
            specs.set(file, result);
        }
    }

    const merged = {
        shard,
        durationMs,
        specs: [...specs.entries()]
            .map(([file, result]) => ({ file, ...result }))
            .sort((left, right) => left.file.localeCompare(right.file)),
    };

    writeFileSync(target, `${JSON.stringify(merged, null, 4)}\n`);

    for (const part of parts) {
        unlinkSync(path.join(directory, part));
    }

    return merged;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [target] = process.argv.slice(2);

    if (!target) {
        console.error('Usage: node merge-timings.mjs <target.json>');
        process.exit(1);
    }

    const merged = mergeWorkerTimings(target);

    if (merged === null) {
        console.log(`No worker timings were written for ${target}.`);
    } else {
        console.log(`Merged ${merged.specs.length} specification timing(s) into ${target}.`);
    }
}
