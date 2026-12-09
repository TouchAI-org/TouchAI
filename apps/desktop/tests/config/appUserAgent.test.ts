import { describe, expect, it } from 'vitest';

import { APP_USER_AGENT, APP_VERSION, DEFAULT_APP_UPDATE_CHANNEL } from '@/config/product';

describe('given the desktop app user agent', () => {
    it('user sees the product, release channel, version, and desktop client', () => {
        expect(APP_USER_AGENT).toBe(`TouchAI/${DEFAULT_APP_UPDATE_CHANNEL}/${APP_VERSION}/desktop`);
    });

    it('user does not see platform or Tauri implementation details', () => {
        expect(APP_USER_AGENT).not.toMatch(/Tauri|Linux|Windows|macOS|x86_64|aarch64/i);
    });
});
