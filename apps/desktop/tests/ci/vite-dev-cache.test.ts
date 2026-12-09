import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { UserConfig } from 'vite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const desktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
async function readConfig(): Promise<UserConfig> {
    // Load Vite in Node, where its native build tools run, outside the DOM test realm.
    return JSON.parse(
        execFileSync(
            process.execPath,
            [
                '--input-type=module',
                '-e',
                `import { loadConfigFromFile } from 'vite';
                 const { config } = await loadConfigFromFile(
                     { command: 'serve', mode: 'development' },
                     'vite.config.ts', process.cwd(), 'silent', undefined, 'runner'
                 );
                 console.log(JSON.stringify({ cacheDir: config.cacheDir,
                     optimizeDeps: config.optimizeDeps, resolve: config.resolve }));`,
            ],
            { cwd: desktopRoot, encoding: 'utf8', timeout: 20_000 }
        )
    );
}

beforeEach(() => {
    vi.stubEnv('TOUCHAI_VITE_CACHE', '');
});
afterEach(() => vi.unstubAllEnvs());

describe('user runs Vite in an isolated worktree', () => {
    it('user given no cache override when starting Vite then gets a worktree-local cache', async () => {
        expect((await readConfig()).cacheDir).toBe(resolve(desktopRoot, '.vite-cache'));
    });

    it('user given an external cache directory when starting Vite then keeps generated files there', async () => {
        const cache = resolve(tmpdir(), 'touchai-vite-cache-fixture');
        vi.stubEnv('TOUCHAI_VITE_CACHE', cache);
        expect((await readConfig()).cacheDir).toBe(cache);
    });

    it('user given junctioned dependencies when starting Vite then gets one Vue instance', async () => {
        expect((await readConfig()).resolve?.dedupe).toEqual(['vue']);
    });

    it('user given lazy settings tabs when opening them then has their dependencies pre-optimized', async () => {
        expect((await readConfig()).optimizeDeps?.include).toEqual(
            expect.arrayContaining([
                '@tauri-apps/api/app',
                '@tauri-apps/api/core',
                '@tauri-apps/api/event',
                '@tauri-apps/api/path',
                '@tauri-apps/api/webviewWindow',
                '@tauri-apps/api/window',
                '@tauri-apps/plugin-dialog',
                '@tauri-apps/plugin-fs',
                '@tauri-apps/plugin-http',
                '@tauri-apps/plugin-notification',
                '@tauri-apps/plugin-opener',
                '@tauri-apps/plugin-process',
                'katex',
                'mermaid',
                'pinia',
                'reka-ui',
                'vue',
                'vue-router',
                'vue-sonner',
            ])
        );
    });
});
