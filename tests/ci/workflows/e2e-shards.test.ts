import { execFileSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { mergeWorkerTimings } from '../../../apps/desktop/e2e-tests/merge-timings.mjs';
import SpecTimingsReporter from '../../../apps/desktop/e2e-tests/reporters/spec-timings.js';
import {
    balanceShards,
    buildShardPlan,
    listSpecFiles,
    parseShardPlan,
    readShardPlan,
    readTimings,
    selectShard,
    type ShardPlan,
    verifyShardPlan,
} from '../../../apps/desktop/e2e-tests/shard.js';

const testDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(testDirectory, '../../..');
const assertScript = resolve(repositoryRoot, '.github/scripts/assert-e2e-shards.mjs');
const temporaryDirectories: string[] = [];

async function createDirectory() {
    const directory = await mkdtemp(join(tmpdir(), 'touchai-e2e-shards-'));
    temporaryDirectories.push(directory);
    return directory;
}

function runAssert(directory: string, count: string) {
    try {
        const stdout = execFileSync(process.execPath, [assertScript, directory, count], {
            encoding: 'utf8',
        });
        return { status: 0, output: stdout };
    } catch (error) {
        const failure = error as { status?: number; stdout?: string; stderr?: string };
        return {
            status: failure.status ?? -1,
            output: `${failure.stdout ?? ''}${failure.stderr ?? ''}`,
        };
    }
}

function shardResult(shard: string, specs: string[] = ['app-start.e2e.js']) {
    return JSON.stringify({ shard, durationMs: 1, specs: specs.map((file) => ({ file })) });
}

afterEach(async () => {
    await Promise.all(
        temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true }))
    );
});

describe('user keeps every E2E specification scheduled', () => {
    it('user sees the committed plan assign each specification to exactly one shard', () => {
        const plan = readShardPlan();
        const available = listSpecFiles();
        const assigned = verifyShardPlan(plan, available);

        expect(assigned.size).toBe(available.length);
        expect(plan.shardCount).toBe(3);
    });

    it('user is blocked when a new specification is added without a shard', () => {
        const plan = readShardPlan();
        const available = [...listSpecFiles(), 'new-feature.e2e.js'];

        expect(() => verifyShardPlan(plan, available)).toThrow(
            'Unassigned specs: new-feature.e2e.js'
        );
    });

    it('user is blocked when the plan still lists a deleted specification', () => {
        const plan = readShardPlan();
        const available = listSpecFiles().filter((name) => name !== plan.shards[0]?.shared[0]);

        expect(() => verifyShardPlan(plan, available)).toThrow('Planned specs that do not exist');
    });

    it('user is blocked when one specification is assigned to two shards', () => {
        const plan = readShardPlan();
        const duplicate = plan.shards[1]?.shared[0];
        const broken: ShardPlan = {
            shardCount: plan.shardCount,
            shards: plan.shards.map((shard, index) => ({
                shared: index === 0 ? [...shard.shared, String(duplicate)] : shard.shared,
                isolated: shard.isolated,
            })),
        };

        expect(() => parseShardPlan(JSON.stringify(broken))).toThrow(
            /is assigned to shard \d and shard \d/
        );
    });
});

describe('user runs one shard without losing the rest of the suite', () => {
    it('user runs every specification when no shard is requested', () => {
        const plan = readShardPlan();
        const selection = selectShard(plan, undefined);
        const assigned = verifyShardPlan(plan);

        expect([...selection.shared, ...selection.isolated].sort()).toEqual(
            [...assigned.keys()].sort()
        );
        expect(selection.isolated).toEqual(plan.shards.flatMap((shard) => shard.isolated));
    });

    it('user runs exactly the shard the workflow names', () => {
        const plan = readShardPlan();

        expect(selectShard(plan, '2/3')).toEqual(plan.shards[1]);
    });

    it.each(['1/4', '4/3', '0/3', 'two'])(
        'user gets a loud failure when the shard value %s cannot be honoured',
        (value) => {
            expect(() => selectShard(readShardPlan(), value)).toThrow();
        }
    );
});

describe('user rebalances shards from measured timings', () => {
    it('user sees the slowest specification alone on the lightest shard', () => {
        const timings = new Map([
            ['slow.e2e.js', 600_000],
            ['fast.e2e.js', 10_000],
            ['medium.e2e.js', 60_000],
        ]);
        const { shards, load } = balanceShards({
            shared: ['slow.e2e.js'],
            isolated: ['fast.e2e.js', 'medium.e2e.js'],
            timings,
            shardCount: 3,
        });

        expect(shards.flatMap((shard) => [...shard.shared, ...shard.isolated]).sort()).toEqual([
            'fast.e2e.js',
            'medium.e2e.js',
            'slow.e2e.js',
        ]);
        expect(Math.max(...load)).toBe(600_000);
        expect(shards[2]?.shared).toEqual(['slow.e2e.js']);
    });

    it('user sees a specification without timings fall back to the median instead of zero', () => {
        const timings = new Map([
            ['known-a.e2e.js', 100_000],
            ['known-b.e2e.js', 300_000],
        ]);
        const { load } = balanceShards({
            shared: [],
            isolated: ['known-a.e2e.js', 'known-b.e2e.js', 'unmeasured.e2e.js'],
            timings,
            shardCount: 3,
        });

        expect(load.reduce((total, value) => total + value, 0)).toBe(600_000);
        expect(load.every((value) => value > 0)).toBe(true);
    });
});

describe('user only gets a shard plan the loader accepts', () => {
    it('user cannot split the suite into more shards than specifications', () => {
        expect(() =>
            buildShardPlan({
                shared: ['first.e2e.js'],
                isolated: ['second.e2e.js'],
                timings: new Map(),
                shardCount: 3,
            })
        ).toThrow('without leaving a shard empty');
    });

    it('user gets a generated plan that the loader accepts', () => {
        const { plan } = buildShardPlan({
            shared: ['first.e2e.js', 'second.e2e.js', 'third.e2e.js'],
            isolated: [],
            timings: new Map(),
            shardCount: 2,
        });

        expect(() => parseShardPlan(JSON.stringify(plan))).not.toThrow();
        expect(plan.shardCount).toBe(2);
        expect(plan.shards.flatMap((shard) => shard.shared).sort()).toEqual([
            'first.e2e.js',
            'second.e2e.js',
            'third.e2e.js',
        ]);
    });
});

describe('user rebuilds the plan from the whole timing artifact', () => {
    it('user gets durations from every shard file in the artifact directory', async () => {
        const directory = await createDirectory();
        await writeFile(
            join(directory, 'e2e-shard-1-of-3.json'),
            JSON.stringify({
                shard: '1/3',
                specs: [{ file: 'one.e2e.js', durationMs: 100, passed: 1 }],
            })
        );
        await writeFile(
            join(directory, 'e2e-shard-2-of-3.json'),
            JSON.stringify({
                shard: '2/3',
                specs: [{ file: 'two.e2e.js', durationMs: 200, passed: 1 }],
            })
        );

        const timings = readTimings(directory);

        expect([...timings.entries()].sort()).toEqual([
            ['one.e2e.js', 100],
            ['two.e2e.js', 200],
        ]);
    });

    it('user can still read a single timings file', async () => {
        const directory = await createDirectory();
        const file = join(directory, 'e2e-shard-1-of-3.json');
        await writeFile(
            file,
            JSON.stringify({ shard: '1/3', specs: [{ file: 'one.e2e.js', durationMs: 100 }] })
        );

        expect([...readTimings(file).entries()]).toEqual([['one.e2e.js', 100]]);
    });
});

describe('user gets timings from the reporter WDIO dispatches to', () => {
    it('user sees each worker write its own part through the reporter events', async () => {
        const directory = await createDirectory();
        const outputFile = join(directory, 'e2e-shard-1-of-3.json');
        const stream = createWriteStream(join(directory, 'discard.log'));
        const runWorker = (cid: string, uid: string, file: string) => {
            const reporter = new SpecTimingsReporter({
                outputFile,
                shard: '1/3',
                writeStream: stream,
            });

            reporter.emit('runner:start', { cid, specs: [file] });
            reporter.emit('test:start', { uid, cid, title: uid, file });
            reporter.emit('test:pass', { uid, cid, file });
            reporter.emit('runner:end', { cid });
        };

        runWorker('0-0', 'shared', '/specs/shared.e2e.js');
        runWorker('0-1', 'isolated', '/specs/isolated.e2e.js');
        stream.end();

        const parts = (await readdir(directory)).filter((name) => name.endsWith('.json')).sort();

        expect(parts).toEqual(['e2e-shard-1-of-3.json.0-0.json', 'e2e-shard-1-of-3.json.0-1.json']);

        const merged = mergeWorkerTimings(outputFile);

        expect(merged?.specs.map((spec) => spec.file)).toEqual([
            'isolated.e2e.js',
            'shared.e2e.js',
        ]);
        expect(merged?.specs.every((spec) => spec.passed === 1)).toBe(true);
    });
});

describe('user gets complete timings from every E2E worker', () => {
    it('user sees per-worker timings folded into one file', async () => {
        const directory = await createDirectory();
        const target = join(directory, 'e2e-shard-1-of-3.json');
        const worker = (specs: unknown[]) =>
            JSON.stringify({ shard: '1/3', durationMs: 1000, specs });

        await writeFile(
            join(directory, 'e2e-shard-1-of-3.json.0-0.json'),
            worker([{ file: 'shared.e2e.js', durationMs: 900, passed: 2, failed: 0, skipped: 0 }])
        );
        await writeFile(
            join(directory, 'e2e-shard-1-of-3.json.0-1.json'),
            worker([{ file: 'isolated.e2e.js', durationMs: 700, passed: 1, failed: 0, skipped: 0 }])
        );

        const merged = mergeWorkerTimings(target);

        expect(merged?.shard).toBe('1/3');
        expect(merged?.durationMs).toBe(2000);
        expect(merged?.specs.map((spec) => spec.file)).toEqual([
            'isolated.e2e.js',
            'shared.e2e.js',
        ]);
        expect(merged?.specs.find((spec) => spec.file === 'shared.e2e.js')?.durationMs).toBe(900);
        expect(await readdir(directory)).toEqual(['e2e-shard-1-of-3.json']);
    });

    it('user gets nothing written when a worker produced no timings', async () => {
        const directory = await createDirectory();

        expect(mergeWorkerTimings(join(directory, 'e2e-shard-1-of-3.json'))).toBeNull();
        expect(await readdir(directory)).toEqual([]);
    });
});

describe('user cannot pass the E2E gate with a missing shard', () => {
    it('user passes when every shard reported its result', async () => {
        const directory = await createDirectory();
        await Promise.all(
            [1, 2, 3].map((shard) =>
                writeFile(
                    join(directory, `e2e-shard-${shard}-of-3.json`),
                    shardResult(`${shard}/3`)
                )
            )
        );

        const result = runAssert(directory, '3');

        expect(result.status).toBe(0);
        expect(result.output).toContain('Verified 3 E2E shard result files');
    });

    it('user is blocked when a shard result never arrived', async () => {
        const directory = await createDirectory();
        await writeFile(join(directory, 'e2e-shard-1-of-3.json'), shardResult('1/3'));
        await writeFile(join(directory, 'e2e-shard-3-of-3.json'), shardResult('3/3'));

        const result = runAssert(directory, '3');

        expect(result.status).toBe(1);
        expect(result.output).toContain('E2E shard result directory is incomplete');
        expect(result.output).toContain('e2e-shard-2-of-3.json');
    });

    it('user is blocked when a shard recorded no specification', async () => {
        const directory = await createDirectory();
        await writeFile(join(directory, 'e2e-shard-1-of-3.json'), shardResult('1/3'));
        await writeFile(join(directory, 'e2e-shard-2-of-3.json'), shardResult('2/3', []));
        await writeFile(join(directory, 'e2e-shard-3-of-3.json'), shardResult('3/3'));

        const result = runAssert(directory, '3');

        expect(result.status).toBe(1);
        expect(result.output).toContain('recorded no specifications');
    });

    it('user is blocked when a shard result claims another shard', async () => {
        const directory = await createDirectory();
        await writeFile(join(directory, 'e2e-shard-1-of-3.json'), shardResult('2/3'));
        await writeFile(join(directory, 'e2e-shard-2-of-3.json'), shardResult('2/3'));
        await writeFile(join(directory, 'e2e-shard-3-of-3.json'), shardResult('3/3'));

        const result = runAssert(directory, '3');

        expect(result.status).toBe(1);
        expect(result.output).toContain('reports shard 2/3, expected 1/3');
    });
});
