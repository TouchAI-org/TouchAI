import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

describe('Tauri CSP IPC source', () => {
    async function readConnectSrc(): Promise<string> {
        const configPath = join(process.cwd(), 'src-tauri', 'tauri.conf.json');
        const config = JSON.parse(await readFile(configPath, 'utf8')) as {
            app?: { security?: { csp?: Record<string, string> } };
        };

        return config.app?.security?.csp?.['connect-src'] ?? '';
    }

    it('user given binary attachment data when the app sends IPC then the transport stays on the custom protocol', async () => {
        const tokens = new Set((await readConnectSrc()).split(/\s+/).filter(Boolean));

        expect(tokens.has('ipc:')).toBe(true);
        expect(tokens.has('http://ipc.localhost')).toBe(true);
    });
});
