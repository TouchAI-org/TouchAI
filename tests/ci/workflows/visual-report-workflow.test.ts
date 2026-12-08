import { data, Evaluator, Lexer, Parser } from '@actions/expressions';
import { describe, expect, it } from 'vitest';

import { interpolate, readWorkflow, type WorkflowJob } from './workflow-test-helpers';

const REPORT_STEP = 'Post the report on the pull request';

/**
 * GitHub ANDs an implicit `success()` into an `if` that names no status function, so a
 * step guarded only by an output check is skipped after the comparison step fails —
 * which is the one run whose report a reviewer needs.
 */
function expectReportRunsAfterFailure(workflowFile: string, jobId: string) {
    const job = readWorkflow(workflowFile).jobs[jobId] as WorkflowJob;

    expect(job).toBeDefined();

    const reportSteps = job.steps.filter((step) => step.name === REPORT_STEP);

    expect(reportSteps).toHaveLength(1);
    expect(reportSteps[0]?.if).toBe("${{ !cancelled() && steps.app.outputs.token != '' }}");
}

describe('user reads the visual report after a failed comparison', () => {
    it('user still gets the app layer report when an E2E baseline differs', () => {
        expectReportRunsAfterFailure('e2e-smoke.yml', 'desktop-e2e-smoke-windows');
    });

    it('user still gets the component layer report when a component baseline differs', () => {
        expectReportRunsAfterFailure('visual-components.yml', 'component-visual');
    });
});

function conditionRuns(
    source: string,
    context: Record<string, unknown>,
    status: 'success' | 'failure' | 'cancelled'
) {
    const functions = [
        { name: 'always', value: true },
        { name: 'success', value: status === 'success' },
        { name: 'failure', value: status === 'failure' },
        { name: 'cancelled', value: status === 'cancelled' },
    ].map(({ name, value }) => ({
        name,
        minArgs: 0,
        maxArgs: 0,
        call: () => new data.BooleanData(value),
    }));
    const expression = source.replace(/^\s*\$\{\{\s*|\s*\}\}\s*$/g, '');
    const ast = new Parser(
        new Lexer(expression).lex().tokens,
        Object.keys(context),
        functions
    ).parse();
    const values = JSON.parse(JSON.stringify(context), data.reviver) as data.Dictionary;
    const result = new Evaluator(
        ast,
        values,
        new Map(functions.map((fn) => [fn.name, fn]))
    ).evaluate();

    // The runner implicitly requires success unless the condition names a status function.
    return (
        (status === 'success' || /\b(always|success|failure|cancelled)\s*\(/.test(expression)) &&
        result.coerceString() === 'true'
    );
}

describe.each([
    { filename: 'e2e-smoke.yml', jobId: 'desktop-e2e-smoke-windows' },
    { filename: 'visual-components.yml', jobId: 'component-visual' },
])('user receives optional reports from $filename', ({ filename, jobId }) => {
    const job = readWorkflow(filename).jobs[jobId] as WorkflowJob;

    it.each([
        { scenario: 'a trusted PR with credentials', expected: true },
        { scenario: 'a failed comparison on a trusted PR', status: 'failure', expected: true },
        {
            scenario: 'a Dependabot PR without credentials',
            author: 'dependabot[bot]',
            actor: 'dependabot[bot]',
            appId: '',
            key: '',
            expected: false,
        },
        {
            scenario: 'a Dependabot PR rerun by a maintainer',
            author: 'dependabot[bot]',
            expected: false,
        },
        { scenario: 'a Dependabot-triggered run', actor: 'dependabot[bot]', expected: false },
        { scenario: 'a missing App ID', appId: '', expected: false },
        { scenario: 'a missing private key', key: '', expected: false },
        { scenario: 'a fork PR', headRepo: 'contributor/TouchAI', expected: false },
        { scenario: 'a merge queue run', eventName: 'merge_group', expected: false },
        { scenario: 'a push run', eventName: 'push', expected: false },
        { scenario: 'baseline regeneration', updateBaselines: true, expected: false },
        { scenario: 'a cancelled run', status: 'cancelled', expected: false },
    ] as const)(
        'user given $scenario when reporting runs then token eligibility is $expected',
        (scenario) => {
            const options = {
                author: 'maintainer',
                actor: 'maintainer',
                appId: 'configured-id',
                key: 'configured-key',
                headRepo: 'TouchAI-org/TouchAI',
                eventName: 'pull_request',
                updateBaselines: false,
                status: 'success' as const,
                ...scenario,
            };
            const context = {
                github: {
                    actor: options.actor,
                    repository: 'TouchAI-org/TouchAI',
                    event_name: options.eventName,
                    event: {
                        pull_request: {
                            user: { login: options.author },
                            head: { repo: { full_name: options.headRepo } },
                        },
                    },
                },
                inputs: { update_visual_baselines: options.updateBaselines },
                secrets: { BOT_APP_ID: options.appId, BOT_APP_PRIVATE_KEY: options.key },
            };
            const env = Object.fromEntries(
                Object.entries((job.env ?? {}) as Record<string, string>).map(([name, value]) => [
                    name,
                    interpolate(value, context),
                ])
            );
            const mint = job.steps.find((step) => step.id === 'app');
            expect(mint?.if).toBeDefined();
            expect(conditionRuns(mint!.if!, { ...context, env }, options.status)).toBe(
                scenario.expected
            );
        }
    );

    it.each([
        { token: '', status: 'success', expected: false },
        { token: '', status: 'failure', expected: false },
        { token: 'issued-token', status: 'failure', expected: true },
        { token: 'issued-token', status: 'cancelled', expected: false },
    ] as const)(
        'user given token "$token" and $status when reporting runs then posting is $expected',
        ({ token, status, expected }) => {
            const report = job.steps.find((step) => step.name === REPORT_STEP);
            expect(
                conditionRuns(report!.if!, { steps: { app: { outputs: { token } } } }, status)
            ).toBe(expected);
        }
    );
});
