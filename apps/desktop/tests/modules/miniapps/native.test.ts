import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createMiniappCatalog } from '@/modules/miniapps/catalog';
import { miniappPackages } from '@/modules/miniapps/native.io';

import { loanManifest, packageFiles, revision } from '../../fixtures/miniapps/fixtures';
import { interceptTauriInvoke, type TauriInvokeCall } from '../../utils/tauri';

const mockInvoke =
    vi.fn<(command: string, payload?: TauriInvokeCall['payload']) => Promise<unknown>>();
beforeEach(() => {
    interceptTauriInvoke(({ cmd, payload }, next) =>
        cmd.startsWith('miniapp_')
            ? payload === undefined
                ? mockInvoke(cmd)
                : mockInvoke(cmd, payload)
            : next()
    );
});

function inspectionFixture() {
    return {
        packages: [
            {
                packagePath: 'app-loan/revisions/rev-one',
                digest: revision,
                manifest: loanManifest(),
                files: packageFiles,
                totalBytes: 1250,
            },
        ],
        diagnostics: [],
        truncated: false,
    };
}

describe('user inspects local Miniapp packages without installing them', () => {
    beforeEach(() => {
        mockInvoke.mockReset();
    });

    it('user receives an immutable review candidate after choosing a folder in the native picker', async () => {
        mockInvoke.mockResolvedValue(inspectionFixture().packages[0]);
        const imported = await miniappPackages.importPackage();
        expect(imported?.digest).toBe(revision);
        expect(Object.isFrozen(imported?.manifest)).toBe(true);
        expect(imported).not.toHaveProperty('appId');
        expect(mockInvoke).toHaveBeenCalledWith('miniapp_import_package');
    });

    it('user cancels the native folder picker without receiving a candidate', async () => {
        mockInvoke.mockResolvedValue(null);
        expect(await miniappPackages.importPackage()).toBeNull();
    });

    it('user rejects malformed native import metadata before it can enter the package list', async () => {
        mockInvoke.mockResolvedValue({ ...inspectionFixture().packages[0], digest: 'invalid' });
        await expect(miniappPackages.importPackage()).rejects.toThrow('INVALID_SNAPSHOT');
    });

    it('user sees validated metadata and registered modes when inspecting a package', async () => {
        mockInvoke.mockResolvedValue(inspectionFixture());
        const result = await miniappPackages.inspect();
        expect(result.packages[0]?.manifest.name).toBe('Loan planner');
        expect(
            result.packages[0]?.manifest.contributes.entries[0]?.modes.conversation_app
        ).toBeDefined();
        expect(result.packages[0]).not.toHaveProperty('appId');
        expect(result.packages[0]).not.toHaveProperty('enabled');
        expect(Object.isFrozen(result.packages[0]?.manifest)).toBe(true);
        expect(mockInvoke).toHaveBeenCalledWith('miniapp_inspect_packages');
        // An inspection candidate cannot accidentally become an enabled search snapshot.
        expect(() => createMiniappCatalog(result.packages as never)).toThrow('INVALID_SNAPSHOT');
    });

    it('user sees invalid manifests isolated while a valid neighbouring package stays visible', async () => {
        const result = inspectionFixture();
        const original = result.packages[0]!;
        mockInvoke.mockResolvedValue({
            ...result,
            packages: [
                original,
                { ...original, packagePath: 'broken/revisions/one', manifest: {} },
            ],
            diagnostics: [{ packagePath: 'unreadable/revisions/one', code: 'PACKAGE_UNREADABLE' }],
        });
        const inspected = await miniappPackages.inspect();
        expect(inspected.packages).toHaveLength(1);
        expect(inspected.diagnostics).toEqual([
            { packagePath: 'unreadable/revisions/one', code: 'PACKAGE_UNREADABLE' },
            { packagePath: 'broken/revisions/one', code: 'INVALID_MANIFEST' },
        ]);
    });

    it('user sees malformed bridge metadata rejected instead of inventing an installed identity', async () => {
        const result = inspectionFixture();
        mockInvoke.mockResolvedValue({
            ...result,
            packages: [{ ...result.packages[0], digest: 'r1' }],
        });
        await expect(miniappPackages.inspect()).rejects.toThrow('INVALID_SNAPSHOT');
    });

    it('user sees an empty missing directory and an explicit incomplete-scan indicator', async () => {
        mockInvoke.mockResolvedValue({ packages: [], diagnostics: [], truncated: true });
        expect(await miniappPackages.inspect()).toEqual({
            packages: [],
            diagnostics: [],
            truncated: true,
        });
    });

    it('user sees native failures propagated so the management view can keep the previous list', async () => {
        const failure = new Error('MINIAPP_IO');
        mockInvoke.mockRejectedValue(failure);
        await expect(miniappPackages.inspect()).rejects.toBe(failure);
    });

    it('user prepares an inspected entry with verified fixed values without installing it', async () => {
        mockInvoke.mockResolvedValueOnce(inspectionFixture());
        const item = (await miniappPackages.inspect()).packages[0]!;
        mockInvoke.mockResolvedValueOnce({
            digest: revision,
            entry: 'tool.html',
            html: '<main>Loan</main>',
            parameters: { principal: 100, termMonths: 360, currency: 'CNY' },
            fixedKeys: ['termMonths'],
        });
        const prepared = await miniappPackages.prepare(
            item,
            'planner',
            'standalone_tool',
            { principal: 100 },
            { termMonths: 360 }
        );
        expect(prepared.parameters).toEqual({ principal: 100, termMonths: 360, currency: 'CNY' });
        expect(prepared.html).toBe('<main>Loan</main>');
        expect(Object.isFrozen(prepared.parameters)).toBe(true);
        expect(mockInvoke).toHaveBeenLastCalledWith('miniapp_prepare_entry', {
            request: {
                packagePath: item.packagePath,
                digest: revision,
                entryId: 'planner',
                mode: 'standalone_tool',
                arguments: { principal: 100 },
                fixedBindings: { termMonths: 360 },
            },
        });
    });

    it('user rejects preparation when the native response identifies a different revision or parameters', async () => {
        mockInvoke.mockResolvedValueOnce(inspectionFixture());
        const item = (await miniappPackages.inspect()).packages[0]!;
        for (const response of [
            {
                digest: `sha256:${'b'.repeat(64)}`,
                entry: 'tool.html',
                html: '<main/>',
                parameters: { principal: 100, termMonths: 12, currency: 'CNY' },
                fixedKeys: [],
            },
            {
                digest: revision,
                entry: 'tool.html',
                html: '<main/>',
                parameters: { principal: 200, termMonths: 12, currency: 'CNY' },
                fixedKeys: [],
            },
        ]) {
            mockInvoke.mockResolvedValueOnce(response);
            await expect(
                miniappPackages.prepare(item, 'planner', 'standalone_tool', { principal: 100 })
            ).rejects.toThrow('INVALID_SNAPSHOT');
        }
    });
});
