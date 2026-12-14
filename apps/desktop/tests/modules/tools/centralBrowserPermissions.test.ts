import { describe, expect, it } from 'vitest';

import { DEFAULT_BROWSER_SETTINGS, evaluateBrowserPermission } from '@/modules/tools/public';

describe('given browser permissions use the session permission mode', () => {
    it('user keeps legacy browser allow settings from bypassing session permissions', () => {
        const config = {
            ...DEFAULT_BROWSER_SETTINGS,
            ...JSON.parse(
                JSON.stringify({
                    permissionMode: 'allow',
                    permissions: { click: 'allow' },
                    allowedDomains: [{ domain: 'example.com' }],
                })
            ),
        };

        expect(
            evaluateBrowserPermission(config, 'navigate', { url: 'https://example.com' }, 'ask')
        ).toMatchObject({
            decision: 'ask',
        });
    });

    it('user can edit a page without approval but still approves navigation in accept edits mode', () => {
        expect(
            evaluateBrowserPermission(DEFAULT_BROWSER_SETTINGS, 'type', {}, 'accept-edits')
        ).toMatchObject({ decision: 'allow' });
        expect(
            evaluateBrowserPermission(DEFAULT_BROWSER_SETTINGS, 'navigate', {}, 'accept-edits')
        ).toMatchObject({ decision: 'ask' });
    });

    it('user keeps automatic browser actions approval-gated when the provider mode is unsupported', () => {
        expect(
            evaluateBrowserPermission(DEFAULT_BROWSER_SETTINGS, 'click', {}, 'auto')
        ).toMatchObject({ decision: 'ask' });
    });

    it('user keeps blocked browser domains denied even with full access', () => {
        const config = {
            ...DEFAULT_BROWSER_SETTINGS,
            blockedDomains: [{ domain: 'blocked.example' }],
        };

        expect(
            evaluateBrowserPermission(
                config,
                'navigate',
                { url: 'https://blocked.example/path' },
                'full-access'
            )
        ).toMatchObject({ decision: 'deny' });
    });
});
