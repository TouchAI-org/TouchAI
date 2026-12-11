import { readFileSync, writeFileSync } from 'node:fs';

{
    const file = 'tooling/ci/classify.mjs';
    let source = readFileSync(file, 'utf8');
    const from = `        const expectedCount = context.payload.pull_request?.changed_files;

        if (files.length === 0 || (Number.isInteger(expectedCount) && expectedCount !== files.length)) {
            return null;
        }

        return files;`;
    const to = `        const expectedCount = context.payload.pull_request?.changed_files;

        if (
            files.length === 0 ||
            (Number.isInteger(expectedCount) && expectedCount !== files.length)
        ) {
            return null;
        }

        // The inventory is read live, but this run belongs to the revision the event fired
        // for. If the pull request moved since then, the file list describes a different
        // tree, and an equal file count would hide it: classify conservatively rather than
        // judge this revision by the next one's diff.
        const eventHead = context.payload.pull_request?.head?.sha;

        if (eventHead !== undefined) {
            const current = await github.rest.pulls.get({
                ...context.repo,
                pull_number: context.issue.number,
            });

            if (current?.data?.head?.sha !== eventHead) {
                return null;
            }
        }

        return files;`;

    if (!source.includes(from)) throw new Error('pull_request block not found');
    writeFileSync(file, source.replace(from, to));
}

{
    const file = 'tooling/ci/classify.d.mts';
    let source = readFileSync(file, 'utf8');
    const from = `        pulls: { listFiles: unknown };`;
    const to = `        pulls: {
            listFiles: unknown;
            get: (
                params: Record<string, unknown>
            ) => Promise<{ data?: { head?: { sha?: string } } }>;
        };`;

    if (!source.includes(from)) throw new Error('pulls type not found');
    writeFileSync(file, source.replace(from, to));
}

{
    const file = 'tests/ci/workflows/workflow-test-helpers.ts';
    let source = readFileSync(file, 'utf8');

    source = source.replace(
        `    compareData?: Record<string, unknown>;
    compareError?: Error;
}`,
        `    compareData?: Record<string, unknown>;
    compareError?: Error;
    liveHeadSha?: string;
}`
    );

    const from = `    const github = {
        paginate,
        rest: {
            pulls: { listFiles },
            repos: { compareCommits },
        },
    };`;
    const to = `    const getPullRequest = async () => ({
        data: {
            head: {
                sha:
                    options.liveHeadSha ??
                    (options.payload?.pull_request as { head?: { sha?: string } } | undefined)?.head
                        ?.sha,
            },
        },
    });
    const github = {
        paginate,
        rest: {
            pulls: { listFiles, get: getPullRequest },
            repos: { compareCommits },
        },
    };`;

    if (!source.includes(from)) throw new Error('github mock not found');
    writeFileSync(file, source.replace(from, to));
}

console.log('revision guard added');
