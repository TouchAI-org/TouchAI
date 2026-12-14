import { describe, expect, it } from 'vitest';

import { DEFAULT_BROWSER_SETTINGS } from '@/modules/tools/public';
import { evaluateBrowserPermission } from '@/modules/tools/public';

describe('given browser actions use the conversation permission mode', () => {
    it('user can inspect pages without approval in needs approval mode', () => {
        expect(evaluateBrowserPermission(DEFAULT_BROWSER_SETTINGS, 'dom', {}, 'ask')).toMatchObject(
            {
                decision: 'allow',
            }
        );
    });

    it('user can edit a page in accept edits mode but still approves navigation', () => {
        expect(
            evaluateBrowserPermission(DEFAULT_BROWSER_SETTINGS, 'type', {}, 'accept-edits')
        ).toMatchObject({ decision: 'allow' });
        expect(
            evaluateBrowserPermission(DEFAULT_BROWSER_SETTINGS, 'navigate', {}, 'accept-edits')
        ).toMatchObject({ decision: 'ask' });
    });

    it('user still approves browser actions when automatic permission handling is unavailable', () => {
        expect(
            evaluateBrowserPermission(DEFAULT_BROWSER_SETTINGS, 'navigate', {}, 'auto')
        ).toMatchObject({ decision: 'ask' });
    });

    it('user cannot navigate to a blocked domain even in full access mode', () => {
        const config = {
            ...DEFAULT_BROWSER_SETTINGS,
            blockedDomains: [{ domain: 'example.com' }],
        };

        expect(
            evaluateBrowserPermission(
                config,
                'navigate',
                { url: 'https://sub.example.com/private' },
                'full-access'
            )
        ).toMatchObject({ decision: 'deny', reason: 'domain-blocked' });
    });

    it('user chooses a browser session explicitly when multiple sessions are available', () => {
        expect(
            evaluateBrowserPermission(
                DEFAULT_BROWSER_SETTINGS,
                'connect_existing',
                { availableSessionCount: 2 },
                'full-access'
            )
        ).toMatchObject({
            decision: 'ask',
            reason: 'multiple-existing-browser-sessions-require-user-selection',
        });
    });
});
