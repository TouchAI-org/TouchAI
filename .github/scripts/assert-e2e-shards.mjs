#!/usr/bin/env node

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const [directory, rawCount, ...extraArguments] = process.argv.slice(2);
const count = Number(rawCount);

if (
    extraArguments.length > 0 ||
    !directory ||
    !Number.isSafeInteger(count) ||
    count <= 0 ||
    String(count) !== rawCount
) {
    console.error(
        'Usage: node .github/scripts/assert-e2e-shards.mjs <directory> <positive integer shard count>'
    );
    process.exit(1);
}

const expected = Array.from(
    { length: count },
    (_, index) => `e2e-shard-${index + 1}-of-${count}.json`
).sort();

let entries;

try {
    entries = await readdir(directory, { withFileTypes: true });
} catch (error) {
    console.error(`E2E shard result directory is not readable: ${directory}`);
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
}

const actual = entries.map((entry) => entry.name).sort();
const invalidEntries = entries.filter((entry) => !entry.isFile());

if (
    invalidEntries.length > 0 ||
    actual.length !== expected.length ||
    actual.some((filename, index) => filename !== expected[index])
) {
    console.error(`E2E shard result directory is incomplete: ${directory}`);

    for (const entry of invalidEntries) {
        console.error(`Invalid entry (not a regular file): ${entry.name}`);
    }

    console.error(`Expected files: ${expected.join(', ')}`);
    console.error(`Actual entries: ${actual.length > 0 ? actual.join(', ') : '<none>'}`);
    process.exit(1);
}

// A file with the right name can still be an empty shard: a runner that crashed before
// the first specification finished leaves nothing to balance the next run against. The
// result is read here so that is a failure rather than a silently missing measurement.
for (const filename of expected) {
    const shardIndex = Number(/^e2e-shard-(\d+)-of-\d+\.json$/u.exec(filename)?.[1] ?? 0);

    let result;

    try {
        result = JSON.parse(await readFile(join(directory, filename), 'utf8'));
    } catch (error) {
        console.error(`E2E shard result is not readable JSON: ${filename}`);
        console.error(error instanceof Error ? error.message : String(error));
        process.exit(1);
    }

    const reportedShard = Number(String(result?.shard ?? '').split('/')[0]);

    if (reportedShard !== shardIndex) {
        console.error(
            `E2E shard result ${filename} reports shard ${result?.shard ?? '<missing>'}, expected ${shardIndex}/${count}.`
        );
        process.exit(1);
    }

    if (!Array.isArray(result?.specs) || result.specs.length === 0) {
        console.error(`E2E shard result ${filename} recorded no specifications.`);
        process.exit(1);
    }
}

console.log(`Verified ${count} E2E shard result files in ${directory}.`);
