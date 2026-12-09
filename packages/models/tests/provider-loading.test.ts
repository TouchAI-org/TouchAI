import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

const execute = promisify(execFile);
const cwd = fileURLToPath(new URL('../', import.meta.url));

describe('given the installed provider dependency graph', () => {
    for (const provider of ['alibaba', 'deepseek', 'moonshotai', 'xai']) {
        it(`user with ${provider} configured when loading its SDK then can create the provider`, async () => {
            // A native ESM import catches missing exports that a CJS transform can hide.
            const script = `
                const sdk = await import(${JSON.stringify(`@ai-sdk/${provider}`)});
                const create = Object.entries(sdk).find(([name]) => name.startsWith('create'))?.[1];
                if (typeof create !== 'function' || typeof create({ apiKey: 'fixture' }) !== 'function') {
                    throw new Error('The provider factory is unavailable');
                }
                console.log('ready');
            `;
            const result = await execute(process.execPath, ['--input-type=module', '-e', script], {
                cwd,
                windowsHide: true,
                timeout: 10_000,
            });
            expect(result.stdout.trim()).toBe('ready');
        });
    }
});
