/**
 * Records how long each specification took, so the shard plan can be rebalanced from
 * measurements instead of guesses.
 *
 * The official `@wdio/json-reporter` would be the obvious dependency, but it reports
 * suites in its own nested shape, and the only consumer here needs one flat number per
 * spec file. Reshaping that output would be more code than reading the four public
 * reporter hooks this file uses, and it would put a version-sensitive format between the
 * measurement and the planner.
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

const emptyResult = () => ({ durationMs: 0, passed: 0, failed: 0, skipped: 0 });

export default class SpecTimingsReporter {
    constructor(options = {}) {
        this.outputFile = options.outputFile ?? process.env.TOUCHAI_E2E_TIMINGS_FILE;
        this.shard = options.shard ?? process.env.TOUCHAI_E2E_SHARD ?? '1/1';
        this.results = new Map();
        this.startedAt = Date.now();
    }

    resultFor(file) {
        const key = path.basename(String(file ?? 'unknown'));

        if (!this.results.has(key)) {
            this.results.set(key, emptyResult());
        }

        return this.results.get(key);
    }

    record(test, outcome) {
        const result = this.resultFor(test?.file);
        const duration = Number(test?.duration);

        if (Number.isFinite(duration) && duration > 0) {
            result.durationMs += duration;
        }

        result[outcome] += 1;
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
        if (!this.outputFile) {
            return;
        }

        const specs = [...this.results.entries()]
            .map(([file, result]) => ({ file, ...result }))
            .sort((left, right) => left.file.localeCompare(right.file));

        fs.mkdirSync(path.dirname(this.outputFile), { recursive: true });
        fs.writeFileSync(
            this.outputFile,
            `${JSON.stringify(
                {
                    shard: this.shard,
                    durationMs: Date.now() - this.startedAt,
                    specs,
                },
                null,
                4
            )}\n`
        );
    }
}
