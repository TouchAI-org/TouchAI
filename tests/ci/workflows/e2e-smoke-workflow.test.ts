import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
    readWorkflow,
    type Workflow,
    type WorkflowJob,
    type WorkflowStep,
} from './workflow-test-helpers';

const testDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(testDirectory, '../../..');

function job(workflow: Workflow, id: string): WorkflowJob {
    const definition = workflow.jobs[id];

    if (definition === undefined) {
        throw new Error(`Workflow job ${id} is missing.`);
    }

    return definition;
}

function step(jobDefinition: WorkflowJob, name: string): WorkflowStep {
    const definition = jobDefinition.steps.find((candidate) => candidate.name === name);

    if (definition === undefined) {
        throw new Error(`Workflow step ${name} is missing.`);
    }

    return definition;
}

function needs(jobDefinition: WorkflowJob): string[] {
    const value = jobDefinition.needs;

    return Array.isArray(value) ? value : value === undefined ? [] : [value];
}

describe('desktop e2e smoke workflow', () => {
    it('sets WebView2 remote-debugging browser args for Windows CI', async () => {
        const workflow = await readFile(
            resolve(repositoryRoot, '.github/workflows/e2e-smoke.yml'),
            'utf8'
        );

        expect(workflow).toContain('WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:');
        expect(workflow).toContain('--remote-debugging-port=9222');
        expect(workflow).toContain('msEdgeDevToolsWdpRemoteDebugging');
        expect(workflow).toContain('--no-sandbox');
        expect(workflow).toContain('Configure Edge WebDriver');
        expect(workflow).toContain('TOUCHAI_MSEDGEDRIVER_PATH=');
    });

    it('classifies merge_group changes from base/head instead of forcing desktop E2E', async () => {
        const workflow = await readFile(
            resolve(repositoryRoot, '.github/workflows/e2e-smoke.yml'),
            'utf8'
        );

        expect(workflow).toContain('domains: docs,desktop-e2e');
    });

    it('reads the shared classifier instead of a copy inside the workflow', () => {
        const changes = job(readWorkflow('e2e-smoke.yml'), 'changes');
        const checkout = changes.steps.find((candidate) =>
            candidate.uses?.startsWith('actions/checkout@')
        );
        const classify = step(changes, 'Classify changed files');

        // The classifier is repository code, so the job has to check it out. The sparse
        // checkout keeps that to the directories the action and the module live in; it
        // must not pin a ref, because the introducing pull request's base does not have
        // them yet and the action would be missing from the workspace.
        expect(checkout?.with).not.toHaveProperty('ref');
        expect(String(checkout?.with?.['sparse-checkout'])).toContain('tooling/ci');
        expect(String(checkout?.with?.['sparse-checkout'])).toContain('.github/actions');
        expect(classify.uses).toBe('./.github/actions/classify');
        expect(classify.with).toMatchObject({ domains: 'docs,desktop-e2e' });
    });
});

function shardEnv(shard: WorkflowJob, name: string): string {
    const environment = shard.env as Record<string, string> | undefined;

    if (environment?.[name] === undefined) {
        throw new Error(`Job environment ${name} is missing.`);
    }

    return environment[name];
}

describe('user runs the desktop application once and the specs in parallel', () => {
    const workflow = readWorkflow('e2e-smoke.yml');

    it('user sees the build job produce the application the shards consume', () => {
        const build = job(workflow, 'desktop-e2e-build');
        const buildStep = step(build, 'Build desktop smoke app');
        const upload = step(build, 'Upload the built application');

        expect((buildStep.run ?? '').trim()).toBe(
            'pnpm tauri build --debug --no-bundle -- --profile ci-check'
        );
        expect(build.steps.map((candidate) => candidate.name)).not.toContain(
            'Run desktop smoke tests'
        );
        expect(upload.uses).toMatch(/^actions\/upload-artifact@/);
        expect(String(upload.with?.path ?? '')).toContain(
            'apps/desktop/src-tauri/target/e2e/ci-check/*.exe'
        );
        expect(upload.with?.['if-no-files-found']).toBe('error');
    });

    it('user sees three shards download the same build instead of compiling again', () => {
        const shard = job(workflow, 'desktop-e2e-shard');

        expect(shard.strategy).toMatchObject({
            'fail-fast': false,
            matrix: { shard: [1, 2, 3] },
        });
        expect(needs(shard)).toEqual(['changes', 'desktop-e2e-build']);
        expect(shardEnv(shard, 'TOUCHAI_E2E_SHARD')).toBe('${{ matrix.shard }}/3');
        expect(step(shard, 'Download the built application').with).toMatchObject({
            name: 'e2e-app',
            path: 'apps/desktop/src-tauri/target/e2e/ci-check',
        });
        expect(shard.steps.map((candidate) => candidate.name)).not.toContain(
            'Build desktop smoke app'
        );
        expect(
            shard.steps.some((candidate) => candidate.uses?.startsWith('swatinem/rust-cache@'))
        ).toBe(false);
        expect(step(shard, 'Run desktop smoke tests').env).toMatchObject({
            TOUCHAI_E2E_SKIP_BUILD: '1',
        });
    });

    it('user sees every shard keep its own timing and visual artifacts', () => {
        const shard = job(workflow, 'desktop-e2e-shard');
        const timingPath = shardEnv(shard, 'TOUCHAI_E2E_TIMINGS_FILE');

        expect(timingPath).toContain('e2e-shard-${{ matrix.shard }}-of-3.json');
        expect(step(shard, 'Upload the shard result').with).toMatchObject({
            name: 'e2e-shard-${{ matrix.shard }}',
            'if-no-files-found': 'error',
        });
        expect(step(shard, 'Upload the visual diffs').with).toMatchObject({
            name: 'e2e-visual-diffs-${{ matrix.shard }}',
        });
        expect(step(shard, 'Upload the comparison images').with).toMatchObject({
            name: 'e2e-visual-run-${{ matrix.shard }}',
        });
        expect(String(step(shard, 'Upload the comparison images').with?.path ?? '')).toContain(
            '.e2e-runtime/visual/diff'
        );
        expect(step(shard, 'Upload the regenerated baselines').with).toMatchObject({
            name: 'e2e-visual-baselines-${{ matrix.shard }}',
        });
        expect(step(shard, 'Regenerate visual baselines').if).toBe(
            '${{ inputs.update_visual_baselines }}'
        );
    });

    it('user sees the report job verify every shard before posting one report', () => {
        const report = job(workflow, 'desktop-e2e-report');

        expect(report.if).toContain("needs.changes.outputs.desktop_changed == 'true'");
        expect(needs(report)).toEqual(['changes', 'desktop-e2e-build', 'desktop-e2e-shard']);
        expect(step(report, 'Verify every shard artifact').run).toContain(
            '.github/scripts/assert-e2e-shards.mjs'
        );
        expect(step(report, 'Post the report on the pull request').env).toMatchObject({
            LAYER: 'e2e',
        });
        expect(step(report, 'Summarise the visual differences').run).toContain('--layer e2e');
        expect(step(report, 'Summarise the visual differences').run).toContain(
            '--diff-dir "${{ runner.temp }}/visual/diff"'
        );
        expect(step(report, 'Publish the diff images').env).toMatchObject({
            UI_PREVIEW_TOKEN: '${{ secrets.UI_PREVIEW_TOKEN }}',
        });
        expect(step(report, 'Mint an App token').if).toContain('env.HAS_BOT_APP_CREDENTIALS');
    });

    it('user sees the E2E gate require the build, the shards, and the report', () => {
        const required = job(workflow, 'e2e-required');
        const script = step(required, 'Verify required E2E jobs').run ?? '';

        expect(needs(required)).toEqual([
            'changes',
            'desktop-e2e-build',
            'desktop-e2e-shard',
            'desktop-e2e-report',
        ]);
        expect(required.env ?? required.steps[0]?.env).toBeDefined();
        expect(required.steps[0]?.env).toMatchObject({
            DESKTOP_E2E_BUILD_RESULT: "${{ needs['desktop-e2e-build'].result }}",
            DESKTOP_E2E_SHARD_RESULT: "${{ needs['desktop-e2e-shard'].result }}",
            DESKTOP_E2E_REPORT_RESULT: "${{ needs['desktop-e2e-report'].result }}",
        });
        for (const name of ['desktop-e2e-build', 'desktop-e2e-shard', 'desktop-e2e-report']) {
            expect(script).toContain(`required+=("${name}:`);
        }
    });
});
