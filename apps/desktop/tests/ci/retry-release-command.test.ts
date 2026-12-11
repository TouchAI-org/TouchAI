import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

type RetryReleaseCommandModule = {
    isTransientReleaseDownloadError: (output: string) => boolean;
    resolveWindowsCommand: (
        command: string,
        options?: {
            platform?: string;
            env?: NodeJS.ProcessEnv;
            exists?: (candidate: string) => boolean;
        }
    ) => string;
    spawnReleaseCommand: (
        command: string,
        args: string[],
        options?: { maxTailBytes?: number }
    ) => Promise<{ status: number; output: string }>;
    runReleaseCommandWithRetry: (
        command: string,
        args: string[],
        options: {
            attempts: number;
            delayMs: number;
            cwd?: string;
            env?: NodeJS.ProcessEnv;
            log?: (message: string) => void;
            spawnCommand: (
                command: string,
                args: string[]
            ) => Promise<{ status: number; output: string }>;
        }
    ) => Promise<number>;
};

async function loadRetryModule(): Promise<RetryReleaseCommandModule | undefined> {
    try {
        const modulePath = join(process.cwd(), 'scripts/ci/retry-release-command.mjs');
        return (await import(pathToFileURL(modulePath).href)) as RetryReleaseCommandModule;
    } catch {
        return undefined;
    }
}

describe('retry release command', () => {
    it('user given a bare command on a Windows PATH when the release wrapper spawns it then runs the resolved .CMD shim instead of an extensionless script', async () => {
        const retryModule = await loadRetryModule();
        const directory = '/opt/pnpm';
        const present = new Set([
            join(directory, 'pnpm'),
            join(directory, 'pnpm.CMD'),
            join(directory, 'pnpm.ps1'),
        ]);

        const resolved = retryModule?.resolveWindowsCommand('pnpm', {
            platform: 'win32',
            env: {
                // Drive letters would collide with the POSIX PATH separator in
                // this assertion, so the fixture uses absolute POSIX-style
                // directories that exist on every platform.
                PATH: [directory, '/opt/system'].join(delimiter),
                PATHEXT: '.COM;.EXE;.BAT;.CMD',
            },
            exists: (candidate) => present.has(candidate),
        });

        expect(resolved).toBe(join(directory, 'pnpm.CMD'));
    });

    it('user given an executable and a batch shim with the same name when the release wrapper spawns it then prefers the executable', async () => {
        const retryModule = await loadRetryModule();
        const directory = '/opt/node';
        const present = new Set([join(directory, 'node.EXE'), join(directory, 'node.CMD')]);

        const resolved = retryModule?.resolveWindowsCommand('node', {
            platform: 'win32',
            env: { PATH: directory, PATHEXT: '.COM;.EXE;.BAT;.CMD' },
            exists: (candidate) => present.has(candidate),
        });

        expect(resolved).toBe(join(directory, 'node.EXE'));
    });

    it('user given a command that already contains a path separator when the release wrapper spawns it then passes the command through unchanged', async () => {
        const retryModule = await loadRetryModule();
        const notFound = () => {
            throw new Error('the resolver must not search PATH for an explicit path');
        };

        expect(
            retryModule?.resolveWindowsCommand('.\\shims\\release.cmd', {
                platform: 'win32',
                exists: notFound,
            })
        ).toBe('.\\shims\\release.cmd');
    });

    it('user running the release wrapper on a non-Windows platform then passes the bare command through unchanged', async () => {
        const retryModule = await loadRetryModule();

        const resolved = retryModule?.resolveWindowsCommand('pnpm', {
            platform: 'linux',
            env: { PATH: '/usr/local/bin' },
            exists: () => true,
        });

        expect(resolved).toBe('pnpm');
    });

    it('user given a bare command that is missing from PATH when the release wrapper spawns it then leaves the command for the child to resolve', async () => {
        const retryModule = await loadRetryModule();

        const resolved = retryModule?.resolveWindowsCommand('pnpm', {
            platform: 'win32',
            env: { PATH: 'C:\\tools\\pnpm', PATHEXT: '.COM;.EXE;.BAT;.CMD' },
            exists: () => false,
        });

        expect(resolved).toBe('pnpm');
    });
    it('recognizes the GitHub 504 failures seen during release binary downloads', async () => {
        const retryModule = await loadRetryModule();

        expect(retryModule?.isTransientReleaseDownloadError).toBeTypeOf('function');
        expect(
            retryModule?.isTransientReleaseDownloadError(
                'failed to prepare bundled rtk: Status(504, Response[status: 504, status_text: Gateway Time-out])'
            )
        ).toBe(true);
        expect(
            retryModule?.isTransientReleaseDownloadError(
                'failed to bundle project `http status: 504`'
            )
        ).toBe(true);
    });

    it('recognizes the transport and status reasons the bundled download reports', async () => {
        const retryModule = await loadRetryModule();
        const failedDownload = (reason: string) =>
            'failed to prepare bundled rtk: download failed after 3 attempts: ' +
            'https://github.com/rtk-ai/rtk/releases/download/v0.40.0/rtk-x86_64-pc-windows-msvc.zip: ' +
            reason;

        // Each reason below has to match on its own: a fixture that also contains
        // another transient phrase would keep the assertion green after its
        // pattern was deleted.
        expect(
            retryModule?.isTransientReleaseDownloadError(
                failedDownload('tls connection init failed: unexpected eof while reading')
            )
        ).toBe(true);
        expect(
            retryModule?.isTransientReleaseDownloadError(failedDownload('Connection Failed'))
        ).toBe(true);
        expect(retryModule?.isTransientReleaseDownloadError(failedDownload('Network Error'))).toBe(
            true
        );
        expect(retryModule?.isTransientReleaseDownloadError(failedDownload('Dns Failed'))).toBe(
            true
        );
        expect(
            retryModule?.isTransientReleaseDownloadError(
                failedDownload('timed out reading response')
            )
        ).toBe(true);
        expect(
            retryModule?.isTransientReleaseDownloadError(failedDownload('status code 504'))
        ).toBe(true);
    });

    it('does not retry a download that failed verification or does not exist', async () => {
        const retryModule = await loadRetryModule();

        expect(
            retryModule?.isTransientReleaseDownloadError(
                'failed to prepare bundled rtk: digest mismatch for https://example.com/rtk.zip'
            )
        ).toBe(false);
        expect(
            retryModule?.isTransientReleaseDownloadError(
                'failed to prepare bundled rtk: https://example.com/rtk.zip: status code 404'
            )
        ).toBe(false);
    });

    it('retries transient release download failures and returns the successful status', async () => {
        const retryModule = await loadRetryModule();
        const spawnCommand = vi
            .fn()
            .mockResolvedValueOnce({
                status: 1,
                output: 'failed to bundle project `http status: 504`',
            })
            .mockResolvedValueOnce({ status: 0, output: 'release build complete' });

        const status = await retryModule?.runReleaseCommandWithRetry('pnpm', ['tauri', 'build'], {
            attempts: 3,
            delayMs: 0,
            spawnCommand,
        });

        expect(status).toBe(0);
        expect(spawnCommand).toHaveBeenCalledTimes(2);
    });

    it('keeps only a bounded output tail for long command logs', async () => {
        const retryModule = await loadRetryModule();
        const root = await mkdtemp(join(tmpdir(), 'touchai-retry-command-'));
        const scriptPath = join(root, 'long-output.mjs');

        try {
            await writeFile(
                scriptPath,
                [
                    "process.stdout.write('x'.repeat(200));",
                    "process.stderr.write('failed to bundle project http status: 504');",
                    'process.exit(1);',
                ].join('')
            );

            const result = await retryModule?.spawnReleaseCommand('node', [scriptPath], {
                maxTailBytes: 96,
            });

            expect(result?.status).toBe(1);
            expect(result?.output.length).toBeLessThanOrEqual(96);
            expect(result?.output).toContain('http status: 504');
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    });

    it('does not retry non-transient command failures', async () => {
        const retryModule = await loadRetryModule();
        const spawnCommand = vi.fn().mockResolvedValue({
            status: 1,
            output: 'error[E0425]: cannot find function `resize_search_window` in this scope',
        });

        const status = await retryModule?.runReleaseCommandWithRetry('pnpm', ['tauri', 'build'], {
            attempts: 3,
            delayMs: 0,
            spawnCommand,
        });

        expect(status).toBe(1);
        expect(spawnCommand).toHaveBeenCalledTimes(1);
    });

    it('user gets an argument with quotes and spaces passed through unchanged when the release wrapper spawns a command', async () => {
        const retryModule = await loadRetryModule();
        const root = await mkdtemp(join(tmpdir(), 'touchai-retry-command-'));
        const scriptPath = join(root, 'echo-argument.mjs');
        const argument = JSON.stringify({
            version: '1.2.3',
            bundle: { linux: { rpm: { release: '0.beta.1' } } },
        });

        try {
            await writeFile(scriptPath, 'process.stdout.write(process.argv[2] ?? "");');

            const result = await retryModule?.spawnReleaseCommand('node', [scriptPath, argument]);

            expect(result?.status).toBe(0);
            expect(result?.output).toBe(argument);
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    });

    it.skipIf(process.platform !== 'win32')(
        'user given a Windows shim in a spaced path when release arguments contain quotes and metacharacters then receives each argument unchanged',
        async () => {
            const retryModule = await loadRetryModule();
            const root = await mkdtemp(join(tmpdir(), 'touchai release shim '));
            const shimPath = join(root, 'release command.cmd');
            const scriptPath = join(root, 'echo-arguments.cjs');
            const args = [
                '--config',
                JSON.stringify({ version: '1.2.3', productName: 'Touch AI' }),
                'space & pipe | caret ^ bang ! percent %PATH% (parentheses)',
                'quote "inside" and trailing slash\\',
            ];

            try {
                await writeFile(
                    scriptPath,
                    'process.stdout.write(JSON.stringify(process.argv.slice(2)));'
                );
                await writeFile(
                    shimPath,
                    `@echo off\r\n"${process.execPath}" "%~dp0echo-arguments.cjs" %*\r\n`
                );
                const result = await retryModule!.spawnReleaseCommand(shimPath, args);
                expect(result.status).toBe(0);
                expect(JSON.parse(result.output)).toEqual(args);
            } finally {
                await rm(root, { recursive: true, force: true });
            }
        }
    );

    it.skipIf(process.platform !== 'win32')(
        'user given a line break in a Windows shim argument when a release command starts then sees rejection before the child runs',
        async () => {
            const retryModule = await loadRetryModule();
            const root = await mkdtemp(join(tmpdir(), 'touchai release newline '));
            const shimPath = join(root, 'release.cmd');
            const markerPath = join(root, 'child-ran.txt');

            try {
                await writeFile(shimPath, '@echo off\r\necho ran>"%~dp0child-ran.txt"\r\n');
                await expect(
                    retryModule!.spawnReleaseCommand(shimPath, ['first\nsecond'])
                ).rejects.toThrow(/line breaks/i);
                expect(existsSync(markerPath)).toBe(false);
            } finally {
                await rm(root, { recursive: true, force: true });
            }
        }
    );
});
