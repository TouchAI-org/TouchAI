import { installTestMiniapps } from '@tests/utils/miniappHost';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'vue-sonner';

import { setLocale } from '@/i18n';
import MiniappsView from '@/views/SettingsView/components/Miniapps/index.vue';
import { searchSettings } from '@/views/SettingsView/settingsSearch';

import {
    installationFixture,
    loanManifest,
    nextRevision,
    packageFiles,
    revision,
} from '../../fixtures/miniapps/fixtures';
import { interceptTauriInvoke, type TauriInvokeCall } from '../../utils/tauri';

installTestMiniapps();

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
enableAutoUnmount(afterEach);
afterEach(() => toast.dismiss());

function fixture() {
    return {
        packages: [
            {
                packagePath: 'app-loan/revisions/first',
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

describe('user reviews local Miniapp packages in settings', () => {
    it('user given a disabled installation when enabling then reviews permissions before native activation', async () => {
        setLocale('en-US');
        const app = installationFixture();
        mockInvoke.mockImplementation(async (command) =>
            command === 'miniapp_list_installed'
                ? { apps: [app], diagnostics: [], truncated: false }
                : { packages: [], diagnostics: [], truncated: false }
        );
        const wrapper = mount(MiniappsView);
        await flushPromises();
        await wrapper.get('[data-testid="miniapp-enable"]').trigger('click');
        expect(wrapper.text()).toContain('Instance storage');
        expect(
            mockInvoke.mock.calls.filter(([command]) => command === 'miniapp_set_enabled')
        ).toHaveLength(0);
        mockInvoke.mockResolvedValueOnce({
            ...app,
            record: {
                ...app.record,
                generation: 2,
                enabled: true,
                grants: { revision, permissions: ['storage:instance'] },
            },
        });
        await wrapper.get('[data-testid="miniapp-enable-confirm"]').trigger('click');
        await flushPromises();
        expect(wrapper.text()).toContain('Enabled');
        expect(wrapper.find('[data-testid="miniapp-disable"]').exists()).toBe(true);
    });
    beforeEach(() => {
        setLocale('en-US');
        mockInvoke.mockReset();
        mockInvoke.mockImplementation(async (command) =>
            command === 'miniapp_list_installed'
                ? { apps: [], diagnostics: [], truncated: false }
                : fixture()
        );
    });
    afterEach(() => setLocale('zh-CN'));

    it('user imports a folder for review before choosing to install the application', async () => {
        mockInvoke.mockResolvedValue({ packages: [], apps: [], diagnostics: [], truncated: false });
        mockInvoke.mockResolvedValueOnce({ packages: [], diagnostics: [], truncated: false });
        mockInvoke.mockResolvedValueOnce({ apps: [], diagnostics: [], truncated: false });
        const wrapper = mount(MiniappsView);
        await flushPromises();
        mockInvoke.mockResolvedValueOnce(fixture().packages[0]);
        await wrapper.get('[data-testid="miniapp-import"]').trigger('click');
        await flushPromises();
        expect(wrapper.text()).toContain('Loan planner');
        expect(wrapper.text()).toContain('Not installed');
        expect(wrapper.find('[data-testid="miniapp-installed-card"]').exists()).toBe(false);
        expect(wrapper.find('iframe').exists()).toBe(false);
    });

    it('user keeps the visible packages when cancelling import or selecting an invalid package', async () => {
        const wrapper = mount(MiniappsView);
        await flushPromises();
        mockInvoke.mockResolvedValueOnce(null);
        await wrapper.get('[data-testid="miniapp-import"]').trigger('click');
        await flushPromises();
        expect(wrapper.text()).toContain('Loan planner');
        expect(wrapper.find('[role="alert"]').exists()).toBe(false);
        mockInvoke.mockRejectedValueOnce('INVALID_MANIFEST');
        await wrapper.get('[data-testid="miniapp-import"]').trigger('click');
        await flushPromises();
        expect(document.body.textContent).toContain('Invalid declaration');
        expect(wrapper.text()).toContain('Loan planner');
        expect(
            wrapper.get('[data-testid="miniapp-import"]').attributes('disabled')
        ).toBeUndefined();
    });

    it('user sees registered modes and requested permissions when opening package details', async () => {
        const wrapper = mount(MiniappsView);
        await flushPromises();
        expect(wrapper.text()).toContain('Loan planner');
        await wrapper.get('summary').trigger('click');
        expect(wrapper.text()).toContain('Desktop widget');
        expect(wrapper.text()).toContain('Standalone tool');
        expect(wrapper.text()).toContain('Conversation app');
        expect(wrapper.text()).toContain('Instance storage');
        expect(wrapper.text()).toContain('Not installed');
        expect(wrapper.find('iframe').exists()).toBe(false);
        expect(wrapper.find('[role="switch"]').exists()).toBe(false);
    });

    it('user filters the package list by name or entry keyword', async () => {
        const wrapper = mount(MiniappsView);
        await flushPromises();
        await wrapper.get('input').setValue('missing');
        expect(wrapper.text()).not.toContain('Loan planner');
        expect(wrapper.text()).toContain('No matching packages');
        await wrapper.get('input').setValue('mortgage');
        expect(wrapper.text()).toContain('Loan planner');
    });

    it('user keeps the last valid list after a failed refresh and can retry successfully', async () => {
        const wrapper = mount(MiniappsView);
        await flushPromises();
        mockInvoke.mockRejectedValueOnce(new Error('PRIVATE_PATH_OR_CONTENT'));
        await wrapper.get('[data-testid="miniapps-refresh"]').trigger('click');
        await flushPromises();
        expect(wrapper.text()).toContain('Loan planner');
        expect(
            wrapper.get('[data-testid="miniapps-refresh"]').attributes('data-action-state')
        ).toBe('failed');
        expect(wrapper.text()).not.toContain('PRIVATE_PATH_OR_CONTENT');
        mockInvoke.mockResolvedValueOnce({ packages: [], diagnostics: [], truncated: false });
        await wrapper.get('[data-testid="miniapps-refresh"]').trigger('click');
        await flushPromises();
        expect(wrapper.text()).toContain('No local packages');
        expect(
            wrapper.get('[data-testid="miniapps-refresh"]').attributes('data-action-state')
        ).toBe(undefined);
    });

    it('user sees damaged packages and scan limits explained in the selected language', async () => {
        mockInvoke.mockImplementation(async (command) =>
            command === 'miniapp_list_installed'
                ? { apps: [], diagnostics: [], truncated: false }
                : {
                      packages: [],
                      diagnostics: [
                          { packagePath: 'broken/revisions/first', code: 'UNSAFE_PACKAGE' },
                      ],
                      truncated: true,
                  }
        );
        const wrapper = mount(MiniappsView);
        await flushPromises();
        expect(wrapper.text()).toContain('Unsafe package path or link');
        expect(wrapper.text()).toContain('Scan limit reached');
        setLocale('zh-CN');
        await flushPromises();
        expect(wrapper.text()).toContain('包路径或链接不安全');
    });

    it('user finds Miniapps through settings search', () => {
        expect(searchSettings('Miniapps').some((result) => result.section === 'miniapps')).toBe(
            true
        );
    });

    it('user checks an entry with open and fixed parameters and sees the resolved values', async () => {
        const wrapper = mount(MiniappsView);
        await flushPromises();
        await wrapper.get('[data-testid="miniapp-entry-check"]').trigger('click');
        await wrapper.get('[aria-label="Arguments (JSON)"]').setValue('{"principal":100}');
        await wrapper.get('[aria-label="Fixed parameters (JSON)"]').setValue('{"termMonths":360}');
        mockInvoke.mockResolvedValueOnce({
            digest: revision,
            entry: 'tool.html',
            html: '<main>Loan</main>',
            parameters: { principal: 100, termMonths: 360, currency: 'CNY' },
            fixedKeys: ['termMonths'],
        });
        await wrapper.get('form').trigger('submit');
        await flushPromises();
        expect(wrapper.get('[data-testid="miniapp-resolved-parameters"]').text()).toContain('360');
        expect(wrapper.text()).toContain('Parameters valid');
        expect(wrapper.find('iframe').exists()).toBe(false);
    });

    it('user sees fixed overrides rejected and can correct the arguments without restarting settings', async () => {
        const wrapper = mount(MiniappsView);
        await flushPromises();
        await wrapper.get('[data-testid="miniapp-entry-check"]').trigger('click');
        await wrapper
            .get('[aria-label="Arguments (JSON)"]')
            .setValue('{"principal":100,"currency":"CNY"}');
        await wrapper.get('[aria-label="Fixed parameters (JSON)"]').setValue('{"currency":"CNY"}');
        await wrapper.get('form').trigger('submit');
        await flushPromises();
        expect(
            wrapper.get('[data-testid="miniapp-validate-entry"]').attributes('data-action-state')
        ).toBe('failed');
        await wrapper.get('[aria-label="Arguments (JSON)"]').setValue('{"principal":100}');
        expect(
            wrapper.get('[data-testid="miniapp-validate-entry"]').attributes('data-action-state')
        ).toBeUndefined();
        mockInvoke.mockRejectedValueOnce('STALE_RESULT');
        await wrapper.get('form').trigger('submit');
        await flushPromises();
        expect(
            wrapper.get('[data-testid="miniapp-validate-entry"]').attributes('data-action-state')
        ).toBe('failed');
    });

    it('user never sees an old parameter result after editing while validation is pending', async () => {
        const wrapper = mount(MiniappsView);
        await flushPromises();
        await wrapper.get('[data-testid="miniapp-entry-check"]').trigger('click');
        await wrapper.get('[aria-label="Arguments (JSON)"]').setValue('{"principal":100}');
        let finish!: (value: unknown) => void;
        mockInvoke.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                })
        );
        await wrapper.get('form').trigger('submit');
        await wrapper.get('[aria-label="Arguments (JSON)"]').setValue('{"principal":200}');
        finish({
            digest: revision,
            entry: 'tool.html',
            html: '<main/>',
            parameters: { principal: 100, termMonths: 12, currency: 'CNY' },
            fixedKeys: [],
        });
        await flushPromises();
        expect(wrapper.find('[data-testid="miniapp-resolved-parameters"]').exists()).toBe(false);
    });

    it('user sees a stable error when the native boundary returns an unknown error name', async () => {
        const wrapper = mount(MiniappsView);
        await flushPromises();
        await wrapper.get('[data-testid="miniapp-entry-check"]').trigger('click');
        await wrapper.get('[aria-label="Arguments (JSON)"]').setValue('{"principal":100}');
        mockInvoke.mockRejectedValueOnce('constructor');
        await wrapper.get('form').trigger('submit');
        await flushPromises();
        const retry = wrapper.get('[data-testid="miniapp-validate-entry"]');
        expect(retry.attributes('data-action-state')).toBe('failed');
        expect(retry.text()).toContain('Retry');
        expect(retry.attributes('aria-description')).not.toContain('constructor');
    });

    it('user installs a reviewed package and sees the persistent disabled application', async () => {
        const wrapper = mount(MiniappsView);
        await flushPromises();
        mockInvoke.mockResolvedValueOnce(installationFixture());
        await wrapper.get('[data-testid="miniapp-install"]').trigger('click');
        await flushPromises();
        expect(wrapper.get('[data-testid="miniapp-installed-card"]').text()).toContain(
            'Loan planner'
        );
        expect(wrapper.get('[data-testid="miniapp-installed-card"]').text()).toContain('Disabled');
        expect(wrapper.text()).toContain('Application saved');
        expect(wrapper.find('iframe').exists()).toBe(false);
    });

    it('user sees a stale installation error while the inspected package remains available', async () => {
        const wrapper = mount(MiniappsView);
        await flushPromises();
        mockInvoke.mockRejectedValueOnce('STALE_RESULT');
        await wrapper.get('[data-testid="miniapp-install"]').trigger('click');
        await flushPromises();
        expect(document.body.textContent).toContain('Package changed');
        expect(wrapper.text()).toContain('Loan planner');
        expect(wrapper.find('[data-testid="miniapp-installed-card"]').exists()).toBe(false);
    });

    it('user cannot submit another installation while the first save is pending', async () => {
        const wrapper = mount(MiniappsView);
        await flushPromises();
        let finish!: (value: unknown) => void;
        mockInvoke.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                })
        );
        await wrapper.get('[data-testid="miniapp-install"]').trigger('click');
        expect(wrapper.get('[data-testid="miniapp-install"]').attributes('disabled')).toBeDefined();
        expect(
            wrapper.get('[data-testid="miniapps-refresh"]').attributes('disabled')
        ).toBeDefined();
        finish(installationFixture());
        await flushPromises();
        expect(
            wrapper.get('[data-testid="miniapps-refresh"]').attributes('disabled')
        ).toBeUndefined();
    });

    it('user sees retained versions and available updates for an installed application', async () => {
        const app = installationFixture();
        app.revisions.push({ digest: nextRevision, version: '0.9.0' });
        const packages = fixture();
        packages.packages[0]!.digest = `sha256:${'c'.repeat(64)}`;
        mockInvoke.mockImplementation(async (command) =>
            command === 'miniapp_list_installed'
                ? { apps: [app], diagnostics: [], truncated: false }
                : packages
        );
        const wrapper = mount(MiniappsView);
        await flushPromises();
        const installed = wrapper.get('[data-testid="miniapp-installed-card"]');
        expect(installed.find('[data-testid="miniapp-update"]').exists()).toBe(true);
        expect(installed.find('[data-testid="miniapp-rollback"]').exists()).toBe(true);
        expect(installed.text()).toContain('Disabled');
    });

    it('user inspects installed entries after the original source package is removed', async () => {
        const app = installationFixture();
        mockInvoke.mockImplementation(async (command) =>
            command === 'miniapp_list_installed'
                ? { apps: [app], diagnostics: [], truncated: false }
                : { packages: [], diagnostics: [], truncated: false }
        );
        const wrapper = mount(MiniappsView);
        await flushPromises();
        const installed = wrapper.get('[data-testid="miniapp-installed-card"]');
        await installed.get('summary').trigger('click');
        expect(installed.text()).toContain('Desktop widget');
        expect(installed.text()).toContain('Instance storage');
        await installed.get('[data-testid="miniapp-entry-check"]').trigger('click');
        await installed.get('[aria-label="Arguments (JSON)"]').setValue('{"principal":100}');
        mockInvoke.mockResolvedValueOnce({
            digest: revision,
            entry: 'tool.html',
            html: '<main>Loan</main>',
            parameters: { principal: 100, termMonths: 12, currency: 'CNY' },
            fixedKeys: [],
        });
        await installed.get('form').trigger('submit');
        await flushPromises();
        expect(installed.text()).toContain('Parameters valid');
        expect(installed.find('iframe').exists()).toBe(false);
        app.record.generation += 1;
        await wrapper.get('[data-testid="miniapps-refresh"]').trigger('click');
        await flushPromises();
        expect(wrapper.find('form').exists()).toBe(false);
    });

    it('user finds an installed application by a declared keyword after its source is removed', async () => {
        mockInvoke.mockImplementation(async (command) =>
            command === 'miniapp_list_installed'
                ? { apps: [installationFixture()], diagnostics: [], truncated: false }
                : { packages: [], diagnostics: [], truncated: false }
        );
        const wrapper = mount(MiniappsView);
        await flushPromises();
        await wrapper.get('input').setValue('mortgage');
        expect(wrapper.find('[data-testid="miniapp-installed-card"]').exists()).toBe(true);
    });
});
