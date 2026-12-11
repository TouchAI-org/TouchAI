/**
 * Records how long each specification took, so the shard plan can be rebalanced from
 * measurements instead of guesses.
 *
 * Extends `@wdio/reporter` rather than being a plain class: the runner dispatches every
 * event with `reporter.emit(...)`, so a class that does not inherit the base reporter's
 * emitter never receives `onRunnerEnd` and writes nothing.
 *
 * One file per worker. WDIO instantiates a reporter per worker, and a shard runs its
 * shared specs in one worker and each isolated spec in another; a single file would be
 * overwritten by whichever worker finished last. `merge-timings.mjs` folds the parts into
 * the one file the workflow uploads.
 *
 * Enabled only when `TOUCHAI_E2E_TIMINGS_FILE` is set: a local run should not leave
 * files behind, and a reporter that writes unconditionally turns every developer
 * checkout into a source of stale timings.
 *
 * Output shape (`shard` is the `n/m` value from `TOUCHAI_E2E_SHARD`):
 *   { "shard": "2/3", "durationMs": 123456, "specs": [{ "file": "...", "durationMs": 1 }] }
 */

import fs from 'node:fs';
import path from 'node:path';

import WDIOReporter from '@wdio/reporter';

const emptyResult = () => ({ durationMs: 0, passed: 0, failed: 0, skipped: 0 });

export default class SpecTimingsReporter extends WDIOReporter {
    #outputFile;
    #shard;
    #cid = 'worker';
    #startedAt = Date.now();
    #results = new Map();

    constructor(options = {}) {
        // The base class opens `options.logFile` unless a write stream is supplied, and
        // this reporter writes its own JSON instead of a log.
        super({ ...options, logFile: undefined, stdout: true });
        this.#outputFile = options.outputFile ?? process.env.TOUCHAI_E2E_TIMINGS_FILE;
        this.#shard = options.shard ?? process.env.TOUCHAI_E2E_SHARD ?? '1/1';
    }

    onRunnerStart(runner) {
        this.#cid = String(runner?.cid ?? 'worker');
        this.#startedAt = Date.now();
    }

    record(test, outcome) {
        if (!this.#outputFile) {
            return;
        }

        const key = path.basename(String(test?.file ?? 'unknown'));
        const result = this.#results.get(key) ?? emptyResult();
        const duration = Number(test?.duration);

        if (Number.isFinite(duration) && duration > 0) {
            result.durationMs += duration;
        }

        result[outcome] += 1;
        this.#results.set(key, result);
    }

    onTestPass(test) {
        this.record(test, 'passed');
    }

    onTestFail(test) {
        this.record(test, 'failed');
    }

    onTestSkip(test) {
        this.record(test, 'skipped');
    }

    onRunnerEnd() {
        if (!this.#outputFile || this.#results.size === 0) {
            return;
        }

        const specs = [...this.#results.entries()]
            .map(([file, result]) => ({ file, ...result }))
            .sort((left, right) => left.file.localeCompare(right.file));
        const target = `${this.#outputFile}.${this.#cid}.json`;

        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(
            target,
            `${JSON.stringify(
                {
                    shard: this.#shard,
                    durationMs: Date.now() - this.#startedAt,
                    specs,
                },
                null,
                4
            )}\n`
        );
    }
}
