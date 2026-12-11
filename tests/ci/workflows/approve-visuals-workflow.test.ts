import { describe, expect, it } from 'vitest';

import { readWorkflow, type WorkflowJob } from './workflow-test-helpers';

function step(job: WorkflowJob, id: string) {
    const definition = job.steps.find((candidate) => candidate.id === id);

    if (definition === undefined) {
        throw new Error(`Workflow step ${id} is missing.`);
    }

    return definition;
}

describe('user approves visual baselines', () => {
    it('user approves baselines that already match without the run failing', () => {
        const regenerate = readWorkflow('approve-visuals.yml').jobs.regenerate as WorkflowJob;
        const download = step(regenerate, 'download');
        const commit = step(regenerate, 'commit');

        // The artifact is absent exactly when the comparison found nothing to commit, so
        // the presence check must distinguish that from a failed API request.
        expect(download.run).toContain('/artifacts');
        expect(download.run).toContain('available=false');
        expect(download.run).toContain('gh run download');
        expect(commit.if).toBe("steps.download.outputs.available == 'true'");
    });
});
