import { installTestMiniapps } from '@tests/utils/miniappHost';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it } from 'vitest';

import MiniappArtifactSave from '@/components/MiniappArtifactSave.vue';
import { setLocale } from '@/i18n';
import { parseMiniappManifest } from '@/modules/miniapps/manifest';

import { installationFixture, revision } from '../fixtures/miniapps/fixtures';
import { getTauriInvokeCalls, mockTauriCommand } from '../utils/tauri';

installTestMiniapps();

enableAutoUnmount(afterEach);
beforeEach(() => setLocale('en-US'));
afterEach(() => setLocale('zh-CN'));

function respondWithSavedDraft() {
    mockTauriCommand('miniapp_publish_draft', installationFixture());
    mockTauriCommand('miniapp_save_draft', (payload: unknown) => {
        const request = (
            payload as { request: { manifest: unknown; files: Record<string, string> } }
        ).request;
        const draftId = '0c1d9734-594b-41f3-9a86-bfc20af7bf6a';
        return {
            draftId,
            appId: installationFixture().record.appId,
            baseGeneration: null,
            package: {
                packagePath: `draft-${draftId}/revisions/${revision.slice(7)}`,
                digest: revision,
                manifest: parseMiniappManifest(request.manifest, Object.keys(request.files)),
                files: Object.keys(request.files),
                totalBytes: 1000,
            },
            files: request.files,
        };
    });
}

it('user given a completed artifact when explicitly saving then gets a disabled application with the displayed source and chosen surface', async () => {
    respondWithSavedDraft();
    const html =
        '<style>span{color:red}</style><span>42</span><script>document.querySelector("span").textContent="43"</script><iframe src="https://other.test"></iframe><script src="https://other.test/code.js"></script>';
    const wrapper = mount(MiniappArtifactSave, { props: { html, title: 'Calculator' } });
    expect(getTauriInvokeCalls('miniapp_save_draft')).toHaveLength(0);
    await wrapper.get('[data-testid="miniapp-artifact-convert"]').trigger('click');
    await wrapper.get('input').setValue('Saved calculator');
    await wrapper.get('[data-testid="miniapp-artifact-mode-desktop_widget"]').trigger('click');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[role="status"]').text()).toContain('Application saved');
    const request = getTauriInvokeCalls('miniapp_save_draft')[0]!.payload as {
        request: { draftId?: string; manifest: unknown; files: Record<string, string> };
    };
    expect(request.request.draftId).toBeUndefined();
    const manifest = parseMiniappManifest(request.request.manifest, ['index.html']);
    expect(manifest.name).toBe('Saved calculator');
    expect(manifest.permissions).toEqual([]);
    expect(manifest.contributes.entries[0]?.defaultMode).toBe('desktop_widget');
    expect(Object.keys(manifest.contributes.entries[0]!.modes)).toEqual(['desktop_widget']);
    expect(manifest.contributes.search[0]?.mode).toBe('desktop_widget');
    const source = request.request.files['index.html']!;
    expect(source).toContain('<span>42</span>');
    expect(source).toContain('document.querySelector');
    expect(source).not.toContain('other.test');
    expect(getTauriInvokeCalls('miniapp_publish_draft')).toHaveLength(1);
    expect(getTauriInvokeCalls('miniapp_set_enabled')).toHaveLength(0);
    expect(wrapper.find('[data-testid="miniapp-artifact-save"]').exists()).toBe(false);
});

it('user given an artifact conversion when cancelling then writes nothing and keeps the reply available', async () => {
    const wrapper = mount(MiniappArtifactSave, { props: { html: '<output>42</output>' } });
    await wrapper.get('[data-testid="miniapp-artifact-convert"]').trigger('click');
    await wrapper.get('[data-testid="miniapp-artifact-cancel"]').trigger('click');
    expect(wrapper.find('input').exists()).toBe(false);
    expect(wrapper.find('[data-testid="miniapp-artifact-convert"]').exists()).toBe(true);
    expect(getTauriInvokeCalls('miniapp_save_draft')).toHaveLength(0);
});

it('user given a failed application save when retrying then retains the chosen name and completes installation', async () => {
    mockTauriCommand('miniapp_save_draft', () => {
        throw new Error('MINIAPP_IO');
    });
    const wrapper = mount(MiniappArtifactSave, { props: { html: '<output>42</output>' } });
    await wrapper.get('[data-testid="miniapp-artifact-convert"]').trigger('click');
    await wrapper.get('input').setValue('Keep this name');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(
        wrapper.get('[data-testid="miniapp-artifact-save"]').attributes('data-action-state')
    ).toBe('failed');
    expect(wrapper.get('[data-testid="miniapp-artifact-save"]').text()).toContain('Retry');
    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('Keep this name');
    respondWithSavedDraft();
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.find('[data-testid="miniapp-artifact-save"]').exists()).toBe(false);
    expect(wrapper.get('[role="status"]').text()).toContain('Application saved');
});

it('user given a publication failure when retrying then publishes the same saved application without duplicating it', async () => {
    respondWithSavedDraft();
    mockTauriCommand('miniapp_publish_draft', () => {
        throw new Error('MINIAPP_IO');
    });
    const wrapper = mount(MiniappArtifactSave, { props: { html: '<output>42</output>' } });
    await wrapper.get('[data-testid="miniapp-artifact-convert"]').trigger('click');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(
        wrapper.get('[data-testid="miniapp-artifact-save"]').attributes('data-action-state')
    ).toBe('failed');
    expect(getTauriInvokeCalls('miniapp_save_draft')).toHaveLength(1);
    mockTauriCommand('miniapp_publish_draft', installationFixture());
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[role="status"]').text()).toContain('Application saved');
    expect(getTauriInvokeCalls('miniapp_save_draft')).toHaveLength(1);
    expect(getTauriInvokeCalls('miniapp_set_enabled')).toHaveLength(0);
});

it('user given an oversized artifact when saving then sees a recoverable error before any draft is written', async () => {
    const wrapper = mount(MiniappArtifactSave, { props: { html: 'x'.repeat(150001) } });
    await wrapper.get('[data-testid="miniapp-artifact-convert"]').trigger('click');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(
        wrapper.get('[data-testid="miniapp-artifact-save"]').attributes('data-action-state')
    ).toBe('failed');
    expect(getTauriInvokeCalls('miniapp_save_draft')).toHaveLength(0);
});

it.each(['standalone_tool', 'conversation_app'] as const)(
    'user given an artifact when choosing %s then only that registered surface and its instance policy are saved',
    async (mode) => {
        respondWithSavedDraft();
        const wrapper = mount(MiniappArtifactSave, { props: { html: '<span>42</span>' } });
        await wrapper.get('[data-testid="miniapp-artifact-convert"]').trigger('click');
        await wrapper.get(`[data-testid="miniapp-artifact-mode-${mode}"]`).trigger('click');
        await wrapper.get('form').trigger('submit');
        await flushPromises();
        expect(wrapper.find('[role="status"]').exists()).toBe(true);
        const request = getTauriInvokeCalls('miniapp_save_draft')[0]!.payload as {
            request: { manifest: unknown };
        };
        const manifest = parseMiniappManifest(request.request.manifest, ['index.html']);
        expect(Object.keys(manifest.contributes.entries[0]!.modes)).toEqual([mode]);
        expect(manifest.contributes.entries[0]!.modes[mode]!.instancePolicy).toBe(
            mode === 'conversation_app' ? 'per_invocation' : 'reuse'
        );
        expect(manifest.permissions).toEqual([]);
    }
);
