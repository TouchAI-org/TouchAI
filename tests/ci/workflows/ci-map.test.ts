import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const testDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(testDirectory, '../../..');
const workflowsDirectory = resolve(repositoryRoot, '.github/workflows');
const mapPath = resolve(repositoryRoot, 'docs/agents/ci-map.md');

const tiers = [
    '0 Shared',
    '1 Fast',
    '2 Workspace',
    '2 Visual',
    '2 Security',
    '3 Platform',
    '3 End-to-end',
    '4 Post-merge',
    '5 Release',
    '6 Bots',
    'On request',
];

function workflowFiles() {
    return readdirSync(workflowsDirectory)
        .filter((name) => name.endsWith('.yml'))
        .sort();
}

function documentedFiles() {
    const source = readFileSync(mapPath, 'utf8');

    // The table names a workflow by its file; the full path form is accepted too.
    return new Set(
        [...source.matchAll(/`(?:\.github\/workflows\/)?([a-z0-9-]+\.yml)`/g)].flatMap((match) =>
            match[1] === undefined ? [] : [match[1]]
        )
    );
}

describe('user can see where every check runs', () => {
    it('user finds every workflow in the CI map', () => {
        const documented = documentedFiles();
        const undocumented = workflowFiles().filter((name) => !documented.has(name));

        expect(undocumented).toEqual([]);
    });

    it('user is not sent to a workflow that does not exist', () => {
        const existing = new Set(workflowFiles());
        const missing = [...documentedFiles()].filter((name) => !existing.has(name));

        expect(missing).toEqual([]);
    });

    it('user sees every workflow row placed in a known tier', () => {
        const source = readFileSync(mapPath, 'utf8');
        // Only the tier table, not the change-routing table below it, which also names
        // workflow files.
        const section = source.split('## Tiers')[1]?.split('\n## ')[0] ?? '';
        const rows = section.split('\n').filter((line) => /^\| .*\.yml/.test(line));

        expect(rows.length).toBeGreaterThan(0);

        for (const row of rows) {
            const tier = row.split('|')[1]?.trim() ?? '';

            expect(tiers).toContain(tier);
        }
    });
});
