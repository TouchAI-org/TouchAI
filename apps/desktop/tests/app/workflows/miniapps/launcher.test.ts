import { flushPromises } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import { createMiniappLauncher } from '@/app/workflows/miniapps/launcher';
import { AppEvent, eventService } from '@/app/workflows/windows/events';
import { validateMiniappInstallation } from '@/modules/miniapps/management.io';
import { parseMiniappManifest } from '@/modules/miniapps/manifest';
import { SearchActionDispatcher, SearchProviderRegistry } from '@/modules/search';

import {
    installationFixture,
    instanceFixture,
    loanManifest,
    packageFiles,
    revision,
} from '../../../fixtures/miniapps/fixtures';
import { getLastTauriInvokeCall, mockTauriCommand } from '../../../utils/tauri';

function app() {
    const fixture = installationFixture();
    return validateMiniappInstallation({
        ...fixture,
        record: {
            ...fixture.record,
            enabled: true,
            grants: { revision, permissions: ['storage:instance'] },
        },
    });
}
const catalog = (apps = [app()]) => ({ apps, diagnostics: [], truncated: false });
describe('given the main renderer owns the installed Miniapp search integration', () => {
    it('user given a selected cached file when the draft changes during review then opens with the original captured file identity', async () => {
        const manifest = loanManifest();
        manifest.permissions.push('files:read');
        manifest.contributes.search[0]!.accepts = ['file'];
        const raw = installationFixture();
        const fixture = validateMiniappInstallation({
            ...raw,
            package: { ...raw.package, manifest: parseMiniappManifest(manifest, packageFiles) },
            record: {
                ...raw.record,
                enabled: true,
                grants: { revision, permissions: ['storage:instance', 'files:read'] },
            },
        });
        mockTauriCommand('miniapp_read_catalog', catalog([fixture]));
        const file = {
            id: 'selected',
            name: 'report.txt',
            type: 'file' as const,
            path: 'C:/private/report.txt',
            originPath: 'C:/private/report.txt',
            attachmentId: 7,
            hash: 'b'.repeat(64),
            size: 4,
        };
        const input = { files: [{ id: 'selected', name: 'report.txt', kind: 'file' as const }] };
        mockTauriCommand('miniapp_open_window', {
            ...instanceFixture().instance,
            input: { files: [{ ...input.files[0], digest: `sha256:${file.hash}`, size: 4 }] },
        });
        const providers = new SearchProviderRegistry(),
            actions = new SearchActionDispatcher();
        const launcher = createMiniappLauncher(
            { providers, actions },
            async () => {
                file.attachmentId = 99;
                return { arguments: { principal: 100 }, fixedBindings: {} };
            },
            () => ({}),
            () => [file]
        );
        const session = providers.createSession();
        try {
            await launcher.start();
            const results = await session.search({
                query: 'loan',
                intent: 'launcher',
                inputKinds: ['file'],
            });
            expect(
                await session.activate(results.items[0]!, 'primary', actions, {
                    signal: new AbortController().signal,
                    input,
                })
            ).toEqual({ status: 'started' });
            expect(getLastTauriInvokeCall('miniapp_open_window')?.payload).toMatchObject({
                request: { input },
                selectedFiles: [{ id: 'selected', attachmentId: 7, hash: 'b'.repeat(64) }],
            });
            expect(
                JSON.stringify(getLastTauriInvokeCall('miniapp_open_window')?.payload)
            ).not.toContain('C:/private');
        } finally {
            launcher.dispose();
            session.dispose();
        }
    });
    it('user given a failed initial catalog read when starting again then recovers without duplicate registrations', async () => {
        mockTauriCommand('miniapp_read_catalog', () => {
            throw new Error('MINIAPP_SCAN_BUSY');
        });
        const providers = new SearchProviderRegistry(),
            actions = new SearchActionDispatcher();
        const launcher = createMiniappLauncher(
            { providers, actions },
            async () => null,
            () => ({})
        );
        const session = providers.createSession();
        try {
            await expect(launcher.start()).rejects.toThrow();
            mockTauriCommand('miniapp_read_catalog', catalog());
            await launcher.start();
            expect(
                (await session.search({ query: 'loan', intent: 'launcher' })).items
            ).toHaveLength(1);
        } finally {
            launcher.dispose();
            session.dispose();
        }
    });
    it('user when selecting a parameterized result opens its native window with the captured parameters', async () => {
        mockTauriCommand('miniapp_read_catalog', catalog());
        const fixture = app();
        mockTauriCommand('miniapp_open_window', {
            formatVersion: 1,
            generation: 1,
            instanceId: '5592a01f-f31a-4f40-8b1b-54fd0c28aa27',
            appId: fixture.record.appId,
            revisionId: revision,
            entryId: 'planner',
            mode: 'standalone_tool',
            parameters: { principal: 100, currency: 'CNY', termMonths: 12 },
            fixedBindings: { currency: 'CNY' },
            input: null,
            conversationId: null,
            invocationId: null,
            schemaVersion: 1,
            restore: false,
        });
        const providers = new SearchProviderRegistry(),
            actions = new SearchActionDispatcher();
        const launcher = createMiniappLauncher(
            { providers, actions },
            async () => ({ arguments: { principal: 100 }, fixedBindings: { currency: 'CNY' } }),
            () => ({})
        );
        const session = providers.createSession();
        try {
            await launcher.start();
            const results = await session.search({ query: 'loan', intent: 'launcher' });
            expect(
                await session.activate(results.items[0]!, 'primary', actions, {
                    signal: new AbortController().signal,
                })
            ).toEqual({ status: 'started' });
            expect(getLastTauriInvokeCall('miniapp_open_window')?.payload).toMatchObject({
                request: {
                    appId: fixture.record.appId,
                    contributionId: 'open-planner',
                    arguments: { principal: 100, termMonths: 12 },
                    fixedBindings: { currency: 'CNY' },
                },
            });
        } finally {
            launcher.dispose();
            session.dispose();
        }
    });
    it('user when disabling an app in another window loses the old search result before activation', async () => {
        mockTauriCommand('miniapp_read_catalog', catalog());
        const providers = new SearchProviderRegistry(),
            actions = new SearchActionDispatcher();
        const launcher = createMiniappLauncher(
            { providers, actions },
            async () => null,
            () => ({})
        );
        const session = providers.createSession();
        try {
            await launcher.start();
            const first = await session.search({ query: 'loan', intent: 'launcher' });
            expect(first.items).toHaveLength(1);
            mockTauriCommand('miniapp_read_catalog', catalog([]));
            await eventService.emit(AppEvent.MINIAPP_CATALOG_CHANGED, null);
            await flushPromises();
            expect(session.snapshot.items).toEqual([]);
            expect(
                await session.activate(first.items[0]!, 'primary', actions, {
                    signal: new AbortController().signal,
                })
            ).toEqual({ status: 'unavailable' });
        } finally {
            launcher.dispose();
            session.dispose();
        }
    });
});
