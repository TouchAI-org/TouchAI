import { describe, expect, it } from 'vitest';

import { readWorkflow } from './workflow-test-helpers';

describe('given separate needs-info and pull request maintenance jobs', () => {
    for (const [job, excludedType] of [
        ['stale-needs-info', 'pr'],
        ['stale-pull-requests', 'issue'],
    ] as const) {
        it(`user with an existing stale ${excludedType} when ${job} runs then keeps its state and labels`, () => {
            const options = readWorkflow('community.yml').jobs[job]!.steps.find((step) =>
                step.uses?.startsWith('actions/stale@')
            )!.with!;

            // These are independent upstream controls: disabling marking does not
            // disable closing or label removal for an already-stale item.
            expect(options[`days-before-${excludedType}-stale`]).toBe(-1);
            expect(options[`days-before-${excludedType}-close`]).toBe(-1);
            expect(options[`remove-${excludedType}-stale-when-updated`]).toBe(false);
        });
    }
});
