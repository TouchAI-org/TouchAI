import {
    chooseSettingsOption,
    createSettingsPanelFixture,
    openSettingsSelect,
} from '@tests/utils/settingsPanel';
import { mockTauriCommand } from '@tests/utils/tauri';
import { createTestWindowPresentation } from '@tests/utils/windowPresentation';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { beforeEach as beforePresentation } from 'vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BashToolConfig } from '@/app/api/tools/configuration';
import { setLocale, t } from '@/i18n';
import BashToolConfigPanel from '@/views/SettingsView/components/BuiltInTools/components/BashToolConfig.vue';

const { openMock } = vi.hoisted(() => ({ openMock: vi.fn() }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: openMock }));

// Load after the fixture installs OS/network boundary mocks, before timed setup.
await import('@/app/composition/main');

const baseConfig: BashToolConfig = {
    approvalMode: 'high_risk',
    defaultWorkingDirectory: '',
    allowedWorkingDirectories: [],
    timeoutMs: 120_000,
    maxOutputChars: 20_000,
    compactOutput: false,
};
let fixture: Awaited<ReturnType<typeof createSettingsPanelFixture>>;
let wrapper: VueWrapper | undefined;
let rejectShellSave = false;
let holdShellSave: Promise<void> | undefined;

beforeEach(async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Windows');
    openMock.mockReset();
    rejectShellSave = false;
    holdShellSave = undefined;
    fixture = await createSettingsPanelFixture({
        query: {
            beforeQuery: ({ sql, params }) => {
                if (
                    rejectShellSave &&
                    /^(insert|update)/i.test(sql) &&
                    params.includes('bash_shell')
                ) {
                    throw new Error('fixture shell preference write failed');
                }
                if (/^(insert|update)/i.test(sql) && params.includes('bash_shell'))
                    return holdShellSave;
            },
        },
    });
    setLocale('en-US');
    mockTauriCommand('built_in_tools_available_shells', ['bash', 'pwsh', 'powershell']);
});
afterEach(async () => {
    wrapper?.unmount();
    wrapper = undefined;
    await fixture.dispose();
    document.body.innerHTML = '';
});

function mountPanel(config: Partial<BashToolConfig> = {}, disabled = false) {
    wrapper = mount(BashToolConfigPanel, {
        ...fixture.viewOptions,
        props: { modelValue: { ...baseConfig, ...config }, disabled },
    });
    return wrapper;
}
function lastConfig() {
    const events = wrapper!.emitted('update:modelValue');
    expect(events).toBeTruthy();
    const value = events!.at(-1)![0] as BashToolConfig;
    expect(Object.keys(value).sort()).toEqual(Object.keys(baseConfig).sort());
    return value;
}
function picker(index = 0) {
    return wrapper!
        .findAll('button')
        .filter(
            (button) =>
                button.attributes('aria-label') === t('settings.builtInTools.bash.chooseDirectory')
        )[index]!;
}
function addDirectoryButton() {
    return wrapper!.get(`button[aria-label="${t('settings.builtInTools.bash.addDirectory')}"]`);
}
function removeDirectoryButton(index: number) {
    return wrapper!.findAll<HTMLButtonElement>(
        `button[aria-label="${t('settings.builtInTools.bash.removeDirectory')}"]`
    )[index]!.element;
}

describe('given the real builtin configuration controls and a settings-only native picker', () => {
    it.each([
        [['powershell'], ['Automatic', 'Windows PowerShell 5.1']],
        [[], ['Automatic']],
    ])(
        'user opens settings with %j installed and can only select those interpreters',
        async (available, labels) => {
            mockTauriCommand('built_in_tools_available_shells', available);
            mountPanel();
            await flushPromises();
            const options = await openSettingsSelect(wrapper!.get('[role="combobox"]'));
            expect(options.map((option) => option.text())).toEqual(labels);
        }
    );

    it('user reopens settings after uninstalling the saved interpreter and cannot select it', async () => {
        await fixture.window.toolSettings!.updateBashShellPreference('pwsh');
        mockTauriCommand('built_in_tools_available_shells', ['powershell']);
        mountPanel();
        await flushPromises();
        expect(wrapper!.get('[role="combobox"]').text()).toBe('Automatic');
        const options = await openSettingsSelect(wrapper!.get('[role="combobox"]'));
        expect(options.map((option) => option.text())).toEqual([
            'Automatic',
            'Windows PowerShell 5.1',
        ]);
        expect(fixture.saved('bash_shell')).toBe('pwsh');
    });

    it('user replaces an unavailable saved interpreter with automatic selection', async () => {
        await fixture.window.toolSettings!.updateBashShellPreference('pwsh');
        mockTauriCommand('built_in_tools_available_shells', ['bash']);
        mountPanel();
        await flushPromises();
        await chooseSettingsOption(wrapper!.get('[role="combobox"]'), 'Automatic');
        await vi.waitFor(() => expect(fixture.saved('bash_shell')).toBe('auto'));
    });

    it('user waits for interpreter discovery before the selector becomes available', async () => {
        const gate = Promise.withResolvers<string[]>();
        mockTauriCommand('built_in_tools_available_shells', () => gate.promise);
        mountPanel();
        await flushPromises();
        try {
            expect(wrapper!.get<HTMLButtonElement>('[role="combobox"]').element.disabled).toBe(
                true
            );
        } finally {
            gate.resolve(['bash']);
        }
        await flushPromises();
        expect(wrapper!.get<HTMLButtonElement>('[role="combobox"]').element.disabled).toBe(false);
        const options = await openSettingsSelect(wrapper!.get('[role="combobox"]'));
        expect(options.map((option) => option.text())).toEqual(['Automatic', 'Git Bash']);
    });

    it('user sees a load error when interpreter discovery fails and can recover by reopening settings', async () => {
        mockTauriCommand('built_in_tools_available_shells', () => {
            throw new Error('fixture discovery failure');
        });
        mountPanel();
        await flushPromises();
        expect(wrapper!.get('[role="alert"]').text()).toContain('Could not load');
        expect(wrapper!.get<HTMLButtonElement>('[role="combobox"]').element.disabled).toBe(true);
        wrapper!.unmount();
        mockTauriCommand('built_in_tools_available_shells', ['bash']);
        mountPanel();
        await flushPromises();
        expect(wrapper!.find('[role="alert"]').exists()).toBe(false);
        expect(wrapper!.get<HTMLButtonElement>('[role="combobox"]').element.disabled).toBe(false);
    });

    it('user imports a Unix-only preference on Windows and sees automatic without rewriting it', async () => {
        await fixture.window.toolSettings!.updateBashShellPreference('zsh');
        mountPanel();
        await flushPromises();
        expect(wrapper!.get('[role="combobox"]').text()).toBe('Automatic');
        expect(fixture.saved('bash_shell')).toBe('zsh');
    });
    it('user opens shell settings for the first time and can choose automatic or any supported interpreter', async () => {
        mountPanel();
        await flushPromises();
        expect(wrapper!.get('[role="combobox"]').text()).toBe('Automatic');
        const options = await openSettingsSelect(wrapper!.get('[role="combobox"]'));
        expect(options.map((option) => option.text())).toEqual([
            'Automatic',
            'Git Bash',
            'PowerShell 7',
            'Windows PowerShell 5.1',
        ]);
    });

    it.each([
        ['bash', 'Git Bash'],
        ['pwsh', 'PowerShell 7'],
        ['powershell', 'Windows PowerShell 5.1'],
    ])(
        'user selects %s and retains the saved choice when reopening the panel',
        async (value, label) => {
            mountPanel();
            await flushPromises();
            await chooseSettingsOption(wrapper!.get('[role="combobox"]'), label);
            await vi.waitFor(() => expect(fixture.saved('bash_shell')).toBe(value));
            expect(wrapper!.emitted('update:modelValue')).toBeUndefined();
            wrapper!.unmount();
            mountPanel();
            await flushPromises();
            expect(wrapper!.get('[role="combobox"]').text()).toBe(label);
        }
    );

    it('user sees the committed shell and an error after a failed save and can save again', async () => {
        mountPanel();
        await flushPromises();
        rejectShellSave = true;
        await chooseSettingsOption(wrapper!.get('[role="combobox"]'), 'PowerShell 7');
        await vi.waitFor(() =>
            expect(wrapper!.get('[role="alert"]').text()).toContain('Could not save')
        );
        expect(wrapper!.get('[role="combobox"]').text()).toBe('Automatic');
        expect(fixture.saved('bash_shell') ?? 'auto').toBe('auto');
        rejectShellSave = false;
        await chooseSettingsOption(wrapper!.get('[role="combobox"]'), 'Git Bash');
        await vi.waitFor(() => expect(fixture.saved('bash_shell')).toBe('bash'));
        expect(wrapper!.find('[role="alert"]').exists()).toBe(false);
    });

    it('user switches back to automatic and saves that choice', async () => {
        mountPanel();
        await flushPromises();
        await chooseSettingsOption(wrapper!.get('[role="combobox"]'), 'Git Bash');
        await vi.waitFor(() => expect(fixture.saved('bash_shell')).toBe('bash'));
        await chooseSettingsOption(wrapper!.get('[role="combobox"]'), 'Automatic');
        await vi.waitFor(() => expect(fixture.saved('bash_shell')).toBe('auto'));
    });

    it('user cannot submit another shell selection while the first choice is still saving', async () => {
        const gate = Promise.withResolvers<void>();
        holdShellSave = gate.promise;
        mountPanel();
        await flushPromises();
        try {
            await chooseSettingsOption(wrapper!.get('[role="combobox"]'), 'Git Bash');
            expect(wrapper!.get<HTMLButtonElement>('[role="combobox"]').element.disabled).toBe(
                true
            );
        } finally {
            gate.resolve();
        }
        await vi.waitFor(() => expect(fixture.saved('bash_shell')).toBe('bash'));
        await flushPromises();
        expect(wrapper!.get<HTMLButtonElement>('[role="combobox"]').element.disabled).toBe(false);
    });

    it('user sees a shell preference changed in another settings client without reopening the panel', async () => {
        mountPanel();
        await flushPromises();
        await fixture.window.toolSettings!.updateBashShellPreference('pwsh');
        await vi.waitFor(() =>
            expect(wrapper!.get('[role="combobox"]').text()).toBe('PowerShell 7')
        );
    });

    it('user changes approval mode and receives a complete configuration without changing other fields', async () => {
        mountPanel();
        await wrapper!
            .findAll('button')
            .find((button) => button.text() === 'Full access')!
            .trigger('click');
        expect(lastConfig()).toEqual({ ...baseConfig, approvalMode: 'never' });
    });

    it('user picks a default working directory and receives the selected path', async () => {
        openMock.mockResolvedValue('C:/work/project');
        mountPanel();
        await picker().trigger('click');
        await flushPromises();
        expect(lastConfig().defaultWorkingDirectory).toBe('C:/work/project');
    });

    it('user cancels the native directory picker and keeps the existing configuration', async () => {
        openMock.mockResolvedValue(null);
        mountPanel({ defaultWorkingDirectory: 'C:/existing' });
        await picker().trigger('click');
        await flushPromises();
        expect(wrapper!.emitted('update:modelValue')).toBeUndefined();
        expect(wrapper!.get<HTMLInputElement>('input[readonly]').element.value).toBe('C:/existing');
    });

    it('user keeps the directory after a picker failure and can choose it successfully afterward', async () => {
        openMock.mockRejectedValueOnce(new Error('fixture dialog unavailable'));
        mountPanel({ defaultWorkingDirectory: 'C:/existing' });
        await picker().trigger('click');
        await flushPromises();
        expect(wrapper!.emitted('update:modelValue')).toBeUndefined();
        openMock.mockResolvedValue('C:/following');
        await picker().trigger('click');
        await flushPromises();
        expect(lastConfig().defaultWorkingDirectory).toBe('C:/following');
    });

    it('user adds an allowed directory without losing an existing entry', async () => {
        openMock.mockResolvedValue('C:/work/allowed');
        mountPanel({ allowedWorkingDirectories: ['C:/work/first'] });
        await addDirectoryButton().trigger('click');
        await flushPromises();
        expect(lastConfig().allowedWorkingDirectories).toEqual([
            'C:/work/first',
            'C:/work/allowed',
        ]);
    });

    it('user picks an existing allowed directory without duplicating it', async () => {
        openMock.mockResolvedValue('C:/work/first');
        mountPanel({ allowedWorkingDirectories: ['C:/work/first'] });
        await addDirectoryButton().trigger('click');
        await flushPromises();
        expect(lastConfig().allowedWorkingDirectories).toEqual(['C:/work/first']);
    });

    it('user removes one allowed directory and keeps the other entry', async () => {
        mountPanel({ allowedWorkingDirectories: ['C:/work/first', 'C:/work/second'] });
        removeDirectoryButton(0).click();
        await flushPromises();
        expect(lastConfig().allowedWorkingDirectories).toEqual(['C:/work/second']);
    });

    it('user replaces an allowed directory through the native picker', async () => {
        openMock.mockResolvedValue('C:/work/replacement');
        mountPanel({ allowedWorkingDirectories: ['C:/work/first'] });
        await picker(1).trigger('click');
        await flushPromises();
        expect(lastConfig().allowedWorkingDirectories).toEqual(['C:/work/replacement']);
    });

    it('user enables compact output through the actual switch', async () => {
        mountPanel();
        await wrapper!.get('[role="switch"]').trigger('click');
        expect(lastConfig().compactOutput).toBe(true);
    });

    it('user sees the configured directories and both current limits', () => {
        mountPanel({
            defaultWorkingDirectory: 'C:/work/project',
            allowedWorkingDirectories: ['C:/work/allowed'],
        });
        expect(wrapper!.findAll('input').map((input) => input.element.value)).toEqual([
            'C:/work/project',
            'C:/work/allowed',
            '120000',
            '20000',
        ]);
        expect(wrapper!.get('[role="switch"]').attributes('aria-checked')).toBe('false');
    });

    it('user clears a timeout field without unintentionally disabling the current timeout', async () => {
        mountPanel();
        await wrapper!.findAll('input[type="number"]')[0]!.setValue('');
        expect(wrapper!.emitted('update:modelValue')).toBeUndefined();
    });

    it('user explicitly chooses no timeout or edits the output limit and other fields stay unchanged', async () => {
        mountPanel();
        await wrapper!.findAll('input[type="number"]')[0]!.setValue('0');
        expect(lastConfig()).toEqual({ ...baseConfig, timeoutMs: 0 });
        await wrapper!.findAll('input[type="number"]')[1]!.setValue('10000');
        expect(lastConfig()).toEqual({ ...baseConfig, maxOutputChars: 10000 });
    });

    it('user cannot change a disabled configuration or open its directory picker', async () => {
        mountPanel({}, true);
        expect(wrapper!.findAll('button').every((button) => button.element.disabled)).toBe(true);
        await picker().trigger('click');
        expect(openMock).not.toHaveBeenCalled();
        expect(wrapper!.emitted('update:modelValue')).toBeUndefined();
    });

    it('user closes the panel while a picker is open and its late path cannot edit a detached configuration', async () => {
        let finish!: (path: string) => void;
        openMock.mockImplementation(
            () =>
                new Promise<string>((resolve) => {
                    finish = resolve;
                })
        );
        mountPanel();
        await picker().trigger('click');
        wrapper!.unmount();
        finish('C:/late');
        await flushPromises();
        expect(wrapper!.emitted('update:modelValue')).toBeUndefined();
    });

    it('user disables the panel while a picker is open and its late path cannot edit the disabled configuration', async () => {
        let finish!: (path: string) => void;
        openMock.mockImplementation(
            () =>
                new Promise<string>((resolve) => {
                    finish = resolve;
                })
        );
        mountPanel();
        await picker().trigger('click');
        await wrapper!.setProps({ disabled: true });
        finish('C:/late');
        await flushPromises();
        expect(wrapper!.emitted('update:modelValue')).toBeUndefined();
    });
});

beforePresentation(async () => {
    (await createTestWindowPresentation('settings')).install();
});

describe.each(['MacIntel', 'Linux x86_64'])('given shell settings on %s', (platform) => {
    beforeEach(() => {
        vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
        vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(platform);
        mockTauriCommand('built_in_tools_available_shells', ['bash', 'zsh', 'sh', 'pwsh']);
    });

    it('user opens the selector and sees platform-appropriate interpreter choices', async () => {
        mountPanel();
        await flushPromises();
        expect(wrapper!.get('[role="combobox"]').text()).toBe('Automatic');
        const options = await openSettingsSelect(wrapper!.get('[role="combobox"]'));
        expect(options.map((option) => option.text())).toEqual([
            'Automatic',
            'Bash',
            'Zsh',
            'sh',
            'PowerShell 7',
        ]);
    });

    it('user has only sh installed and sees no unavailable interpreters', async () => {
        mockTauriCommand('built_in_tools_available_shells', ['sh']);
        mountPanel();
        await flushPromises();
        const options = await openSettingsSelect(wrapper!.get('[role="combobox"]'));
        expect(options.map((option) => option.text())).toEqual(['Automatic', 'sh']);
    });

    it.each(['Zsh', 'sh'])(
        'user saves %s and retains it when reopening settings',
        async (label) => {
            mountPanel();
            await flushPromises();
            await chooseSettingsOption(wrapper!.get('[role="combobox"]'), label);
            await vi.waitFor(() => expect(fixture.saved('bash_shell')).toBe(label.toLowerCase()));
            wrapper!.unmount();
            mountPanel();
            await flushPromises();
            expect(wrapper!.get('[role="combobox"]').text()).toBe(label);
        }
    );

    it('user imports a Windows-only choice and sees automatic without overwriting the saved preference', async () => {
        await fixture.window.toolSettings!.updateBashShellPreference('powershell');
        mountPanel();
        await flushPromises();
        expect(wrapper!.get('[role="combobox"]').text()).toBe('Automatic');
        expect(fixture.saved('bash_shell')).toBe('powershell');
    });
});
