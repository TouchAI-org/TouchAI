import type { DesktopPlatform } from '@/utils/platform';

import { z } from '../../execution/schema';

export const BASH_SHELL_SETTING_KEY = 'bash_shell';
export const BASH_SHELL_CHOICES = ['auto', 'bash', 'zsh', 'sh', 'pwsh', 'powershell'] as const;
export type BashShellPreference = (typeof BASH_SHELL_CHOICES)[number];

const shellPreferenceSchema = z.enum(BASH_SHELL_CHOICES);

export function getBashShellChoices(platform: DesktopPlatform): readonly BashShellPreference[] {
    return platform === 'windows'
        ? ['auto', 'bash', 'pwsh', 'powershell']
        : platform === 'macos' || platform === 'linux'
          ? ['auto', 'bash', 'zsh', 'sh', 'pwsh']
          : ['auto'];
}

export function resolveBashShellPreference(
    value: BashShellPreference,
    platform: DesktopPlatform
): BashShellPreference {
    return getBashShellChoices(platform).includes(value) ? value : 'auto';
}

export function bashShellName(
    shell: Exclude<BashShellPreference, 'auto'>,
    platform: DesktopPlatform
): string {
    return {
        bash: platform === 'windows' ? 'Git Bash' : 'Bash',
        zsh: 'Zsh',
        sh: 'sh',
        pwsh: 'PowerShell 7',
        powershell: 'Windows PowerShell 5.1',
    }[shell];
}

export function parseBashShellPreference(value: string | null): BashShellPreference {
    const parsed = shellPreferenceSchema.safeParse(value);
    return parsed.success ? parsed.data : 'auto';
}

export function serializeBashShellPreference(value: unknown): string {
    return shellPreferenceSchema.parse(value);
}
