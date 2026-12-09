import type { DesktopPlatform } from '@/utils/platform';

import { z } from '../../execution/schema';

export const BASH_SHELL_SETTING_KEY = 'bash_shell';
const shellPreferenceSchema = z.enum(['auto', 'bash', 'zsh', 'sh', 'pwsh', 'powershell']);
export type BashShellPreference = z.infer<typeof shellPreferenceSchema>;

export function resolveBashShellPreference(
    value: BashShellPreference,
    platform: DesktopPlatform
): BashShellPreference {
    if (platform === 'unknown') return 'auto';
    if (platform === 'windows' && (value === 'zsh' || value === 'sh')) return 'auto';
    if (platform !== 'windows' && value === 'powershell') return 'auto';
    return value;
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
