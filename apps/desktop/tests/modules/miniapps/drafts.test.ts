import { describe, expect, it } from 'vitest';

import { miniappDrafts } from '@/modules/miniapps/drafts.io';

import { installationFixture, revision } from '../../fixtures/miniapps/fixtures';
import { getTauriInvokeCalls, mockTauriCommand } from '../../utils/tauri';

const draftId = '0c1d9734-594b-41f3-9a86-bfc20af7bf6a';
function draftFixture() {
    const app = installationFixture();
    return {
        draftId,
        appId: app.record.appId,
        baseGeneration: null,
        package: { ...app.package, packagePath: `draft-${draftId}/revisions/${revision.slice(7)}` },
        files: {
            'widget.html': '<main>Widget</main>',
            'tool.html': '<main>Tool</main>',
            'conversation.html': '<main>Conversation</main>',
        },
    };
}
describe('given source editing uses host-owned drafts', () => {
    it('user when opening saved source receives immutable declaration and text assets', async () => {
        mockTauriCommand('miniapp_read_draft', draftFixture());
        const draft = await miniappDrafts.read(draftId);
        expect(draft.package.manifest.name).toBe('Loan planner');
        expect(draft.files['tool.html']).toBe('<main>Tool</main>');
        expect(Object.isFrozen(draft.files)).toBe(true);
    });
    it('user when native source identity disagrees gets a stable failure before any publication', async () => {
        mockTauriCommand('miniapp_read_draft', {
            ...draftFixture(),
            draftId: '915d4db7-2065-49fb-9a88-fb197b9d264f',
        });
        await expect(miniappDrafts.read(draftId)).rejects.toThrow('INVALID_SNAPSHOT');
        expect(getTauriInvokeCalls('miniapp_publish_draft')).toHaveLength(0);
    });
    it('user when saving modified source submits the reviewed revision and cannot change the target app', async () => {
        const original = draftFixture();
        mockTauriCommand('miniapp_read_draft', original);
        const draft = await miniappDrafts.read(draftId);
        mockTauriCommand('miniapp_save_draft', {
            ...original,
            appId: '915d4db7-2065-49fb-9a88-fb197b9d264f',
        });
        await expect(
            miniappDrafts.save(draft, draft.package.manifest, {
                'tool.html': '<main>Updated</main>',
            })
        ).rejects.toThrow('INVALID_SNAPSHOT');
        expect(getTauriInvokeCalls('miniapp_save_draft')[0]?.payload).toMatchObject({
            request: { draftId, expectedDigest: revision },
        });
    });
});
