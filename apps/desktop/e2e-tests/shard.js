/**
 * Splits the desktop E2E specifications across CI shards.
 *
 * The suite grew to 23 specs that used to run one after another on a single runner, so
 * the wall clock was bounded by their sum. Files are not equal work — `agent-tools` and
 * the data-management specs spend most of their time waiting for a real WebView2 — so
 * an even file split moves the bottleneck rather than removing it. The split is
 * therefore data: `shard-plan.json` holds the assignment, `--from-timings` rewrites it
 * from measured per-spec durations, and `--verify` fails a pull request that adds a spec
 * without placing it in a shard (otherwise it silently stops running).
 *
 * A shard is not a flat list. The application can only be driven by one WebDriver
 * session at a time, and the specs that share a session must stay in one inner list;
 * the ones that need a fresh process are listed separately. Both classes are preserved
 * when the plan is rebalanced, because that classification belongs to the spec, not to
 * the measurement.
 *
 * Usage:
 *   node shard.js --verify
 *   node shard.js --from-timings <timings.json | directory> [--shards 3]
 */

import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const specsDirectory = path.join(currentDirectory, 'test/specs');
const planFile = path.join(currentDirectory, 'shard-plan.json');
const specSuffix = '.e2e.js';

function assertSpecList(value, where) {
    if (!Array.isArray(value) || !value.every((entry) => typeof entry === 'string')) {
        throw new Error(`${where} must be an array of spec file names.`);
    }

    for (const entry of value) {
        if (!entry.endsWith(specSuffix) || entry.includes('/') || entry.includes('\\')) {
            throw new Error(`${where} contains an unsupported spec entry: ${entry}`);
        }
    }

    return value;
}

export function parseShardPlan(raw) {
    const plan = JSON.parse(raw);

    if (!Number.isSafeInteger(plan?.shardCount) || plan.shardCount <= 0) {
        throw new Error('The shard plan needs a positive integer shardCount.');
    }

    if (!Array.isArray(plan.shards) || plan.shards.length !== plan.shardCount) {
        throw new Error('The shard plan needs one entry per shard.');
    }

    const seen = new Map();

    plan.shards.forEach((shard, index) => {
        const where = `shard ${index + 1}`;
        const shared = assertSpecList(shard?.shared, `${where}.shared`);
        // An empty shared list would make the shard open an application session for
        // nothing, so a shard always owns at least one shared or one isolated spec.
        const isolated = assertSpecList(shard?.isolated, `${where}.isolated`);

        if (shared.length === 0 && isolated.length === 0) {
            throw new Error(`${where} is empty.`);
        }

        for (const name of [...shared, ...isolated]) {
            if (seen.has(name)) {
                throw new Error(
                    `${name} is assigned to shard ${seen.get(name)} and shard ${index + 1}.`
                );
            }

            seen.set(name, index + 1);
        }
    });

    return plan;
}

export function readShardPlan(file = planFile) {
    return parseShardPlan(readFileSync(file, 'utf8'));
}

export function listSpecFiles(directory = specsDirectory) {
    return readdirSync(directory, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(specSuffix))
        .map((entry) => entry.name)
        .sort();
}

/**
 * Fails when the plan and the checkout disagree, in either direction: a spec that is
 * not in the plan would never run in CI, and a plan entry that no longer exists makes
 * the shard fail on a missing file halfway through the run.
 */
export function verifyShardPlan(plan, available = listSpecFiles()) {
    const planned = new Map();

    plan.shards.forEach((shard, index) => {
        for (const name of [...shard.shared, ...shard.isolated]) {
            planned.set(name, index + 1);
        }
    });

    const unplaced = available.filter((name) => !planned.has(name));
    const missing = [...planned.keys()].filter((name) => !available.includes(name));

    if (unplaced.length > 0 || missing.length > 0) {
        const lines = [`The shard plan does not match ${specsDirectory}.`];

        if (unplaced.length > 0) {
            lines.push(`Unassigned specs: ${unplaced.join(', ')}`);
        }

        if (missing.length > 0) {
            lines.push(`Planned specs that do not exist: ${missing.join(', ')}`);
        }

        throw new Error(lines.join('\n'));
    }

    return planned;
}

/**
 * Resolves the `TOUCHAI_E2E_SHARD` value the workflow passes in.
 *
 * No value means "run everything", which is what a developer expects from
 * `pnpm test:e2e` on a checkout without a shard environment. The specs still share one
 * session in that case, so a local run behaves exactly as it did before sharding.
 */
export function selectShard(plan, value) {
    if (value === undefined || value === null || value === '') {
        return {
            shared: plan.shards.flatMap((shard) => shard.shared),
            isolated: plan.shards.flatMap((shard) => shard.isolated),
        };
    }

    const match = /^(\d+)\/(\d+)$/u.exec(String(value).trim());

    if (!match) {
        throw new Error(`TOUCHAI_E2E_SHARD must look like "2/3"; received "${value}".`);
    }

    const index = Number(match[1]);
    const count = Number(match[2]);

    if (count !== plan.shardCount) {
        throw new Error(
            `TOUCHAI_E2E_SHARD asks for ${count} shards but the plan defines ${plan.shardCount}.`
        );
    }

    if (index < 1 || index > count) {
        throw new Error(`TOUCHAI_E2E_SHARD index ${index} is outside 1..${count}.`);
    }

    const shard = plan.shards[index - 1];

    return { shared: [...shard.shared], isolated: [...shard.isolated] };
}

/**
 * Reads measured durations from one timings file or from a directory of them.
 *
 * CI uploads one file per shard, so the artifact a maintainer downloads is a directory.
 * Each spec appears in exactly one shard's file; taking the larger value when it somehow
 * appears twice avoids double counting a spec that was measured on two shards.
 */
export function readTimings(input) {
    const files = statSync(input).isDirectory()
        ? readdirSync(input)
              .filter((name) => name.endsWith('.json'))
              .sort()
              .map((name) => path.join(input, name))
        : [input];
    const timings = new Map();

    for (const file of files) {
        const raw = JSON.parse(readFileSync(file, 'utf8'));

        for (const entry of raw?.specs ?? []) {
            if (typeof entry?.file !== 'string' || !Number.isFinite(entry.durationMs)) {
                continue;
            }

            const name = path.basename(entry.file);
            const duration = Math.max(Number(entry.durationMs), 0);
            timings.set(name, Math.max(timings.get(name) ?? 0, duration));
        }
    }

    return timings;
}

/**
 * Longest-processing-time first onto the lightest shard: with no cross-shard
 * dependencies that is within a few percent of an optimal split, and it needs no
 * search over 23! assignments.
 */
export function balanceShards({ shared, isolated, timings, shardCount }) {
    const shards = Array.from({ length: shardCount }, () => ({ shared: [], isolated: [] }));
    const load = Array.from({ length: shardCount }, () => 0);
    const known = [...timings.values()].filter((value) => value > 0);
    // An unmeasured spec is charged the average of the measured ones. Charging zero would
    // stack every new spec onto whichever shard looks lightest, and a shard that is
    // actually slow would be chosen again because nothing recorded it.
    const fallback =
        known.length > 0 ? known.reduce((total, value) => total + value, 0) / known.length : 1;
    const weight = (name) => timings.get(name) ?? fallback;

    for (const [kind, names] of [
        ['isolated', isolated],
        ['shared', shared],
    ]) {
        const ordered = [...names].sort((left, right) => weight(right) - weight(left));

        for (const name of ordered) {
            const target = load.indexOf(Math.min(...load));
            shards[target][kind].push(name);
            load[target] += weight(name);
        }
    }

    return { shards, load };
}

/**
 * Builds the next plan from measured timings, and proves it loads before anyone writes
 * it: a plan with an empty shard is rejected by `parseShardPlan`, so writing first would
 * leave the repository in a state where `--verify` and the WDIO config both fail.
 */
export function buildShardPlan({ shared, isolated, timings, shardCount }) {
    const total = shared.length + isolated.length;

    if (!Number.isSafeInteger(shardCount) || shardCount <= 0) {
        throw new Error('The shard count must be a positive integer.');
    }

    if (shardCount > total) {
        throw new Error(
            `Cannot split ${total} specs across ${shardCount} shards without leaving a shard empty.`
        );
    }

    const { shards, load } = balanceShards({ shared, isolated, timings, shardCount });
    const plan = {
        shardCount,
        source: 'measured',
        comment:
            'Generated by `node shard.js --from-timings <file>`. Re-run it whenever the specification timings move enough to change which shard is slowest.',
        shards,
    };

    parseShardPlan(JSON.stringify(plan));

    return { plan, load };
}

function main() {
    const args = process.argv.slice(2);
    const currentPlan = readShardPlan();

    if (args.includes('--verify')) {
        const planned = verifyShardPlan(currentPlan);

        console.log(`Verified ${planned.size} E2E specs across ${currentPlan.shardCount} shards.`);
        return;
    }

    const timingsIndex = args.indexOf('--from-timings');

    if (timingsIndex < 0) {
        console.error('Usage: node shard.js --verify | --from-timings <file> [--shards <count>]');
        process.exit(1);
    }

    const timingsFile = args[timingsIndex + 1];
    const shardsFlag = args.indexOf('--shards');
    const shardCount = shardsFlag >= 0 ? Number(args[shardsFlag + 1]) : currentPlan.shardCount;

    if (!timingsFile || !Number.isSafeInteger(shardCount) || shardCount <= 0) {
        console.error(
            '--from-timings needs a timings file or directory, and --shards a positive count.'
        );
        process.exit(1);
    }

    verifyShardPlan(currentPlan);

    const { shared, isolated } = selectShard(currentPlan);
    const { plan, load } = buildShardPlan({
        shared,
        isolated,
        timings: readTimings(timingsFile),
        shardCount,
    });

    writeFileSync(planFile, `${JSON.stringify(plan, null, 4)}\n`);
    console.log(
        `Wrote ${shardCount} shards to shard-plan.json (estimated loads: ${load
            .map((value) => `${Math.round(value)}ms`)
            .join(', ')}).`
    );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        main();
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exit(1);
    }
}
