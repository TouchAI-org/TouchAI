import { describe, expect, it } from 'vitest';

import { assembleMiniappAuthoring } from '@/app/composition/miniapps';
const executeMiniappAuthoring = assembleMiniappAuthoring();

import { installationFixture, nextRevision, revision } from '../../../fixtures/miniapps/fixtures';
import { getTauriInvokeCalls, mockTauriCommand } from '../../../utils/tauri';

const draftId = '0c1d9734-594b-41f3-9a86-bfc20af7bf6a';
function draft() {
    const app = installationFixture();
    return {
        draftId,
        appId: app.record.appId,
        baseGeneration: 1,
        package: { ...app.package, packagePath: `draft-${draftId}/revisions/${revision.slice(7)}` },
        files: { 'tool.html': '<body>Source from the saved app</body>' },
    };
}
describe('given an Agent modifying a saved HTML application', () => {
    it('user when reading source receives bounded text with the original application identity', async () => {
        mockTauriCommand('miniapp_read_draft', draft());
        const result = await executeMiniappAuthoring({
            operation: 'read',
            draftId,
            path: 'tool.html',
            offset: 6,
            limit: 6,
        });
        expect(result).toMatchObject({
            appId: draft().appId,
            digest: revision,
            text: 'Source',
            nextOffset: 12,
        });
    });
    it('user when saving against an old digest keeps the newer draft unchanged', async () => {
        mockTauriCommand('miniapp_read_draft', draft());
        await expect(
            executeMiniappAuthoring({
                operation: 'save',
                draftId,
                expectedDigest: nextRevision,
                files: { 'tool.html': '<body>Old edit</body>' },
            })
        ).rejects.toMatchObject({ code: 'STALE_RESULT' });
        expect(getTauriInvokeCalls('miniapp_save_draft')).toHaveLength(0);
        expect(
            await executeMiniappAuthoring({ operation: 'read', draftId, path: 'tool.html' })
        ).toMatchObject({ text: draft().files['tool.html'] });
    });
    it('user when publishing an exact saved draft updates its original identity without granting permissions', async () => {
        mockTauriCommand('miniapp_read_draft', draft());
        mockTauriCommand('miniapp_publish_draft', installationFixture());
        expect(
            await executeMiniappAuthoring({
                operation: 'publish',
                draftId,
                expectedDigest: revision,
            })
        ).toMatchObject({ appId: draft().appId, digest: revision, enabled: false });
        expect(getTauriInvokeCalls('miniapp_set_enabled')).toHaveLength(0);
    });
    it('user when cancelling before a draft is created gets no stored application', async () => {
        const controller = new AbortController();
        controller.abort();
        await expect(
            executeMiniappAuthoring(
                { operation: 'create', manifest: {}, files: {} },
                controller.signal
            )
        ).rejects.toBeDefined();
        expect(getTauriInvokeCalls('miniapp_save_draft')).toHaveLength(0);
    });
});
