import { spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { readWorkflow, runClassifier } from '../workflows/workflow-test-helpers';

const root = new URL('../../../', import.meta.url);
const workspaceCommandTimeout = 180_000;
const workspaceTestTimeout = workspaceCommandTimeout * 4;

function terminateChildProcessTree(pid: number): void {
    if (process.platform === 'win32') {
        const termination = spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
            encoding: 'utf8',
            timeout: 10_000,
            windowsHide: true,
        });
        if (termination.error) throw termination.error;
        if (termination.status !== 0) {
            throw new Error(`Could not terminate timed-out workspace command ${pid}.`);
        }
        return;
    }

    try {
        process.kill(-pid, 'SIGKILL');
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
}

interface WorkspaceCommandResult {
    error?: NodeJS.ErrnoException;
    status: number | null;
    stderr: string;
}

function runWorkspaceCommand(
    command: string,
    args: string[],
    options: {
        cwd: string;
        timeout: number;
        timeoutStartMarker?: string;
        timeoutStartTimeout?: number;
        shell?: boolean;
        env?: NodeJS.ProcessEnv;
    }
): Promise<WorkspaceCommandResult> {
    return new Promise((resolve) => {
        const child = spawn(command, args, {
            cwd: options.cwd,
            env: options.env,
            shell: options.shell,
            detached: process.platform !== 'win32',
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stderr = '';
        let timedOut = false;
        let terminationError: Error | undefined;
        let timeout: ReturnType<typeof setTimeout> | null = null;
        const armTimeout = (duration: number) => {
            timeout = setTimeout(() => {
                if (
                    child.pid === undefined ||
                    child.exitCode !== null ||
                    child.signalCode !== null
                ) {
                    return;
                }
                timedOut = true;
                try {
                    terminateChildProcessTree(child.pid);
                } catch (error) {
                    terminationError = error instanceof Error ? error : new Error(String(error));
                }
            }, duration);
        };
        const timeoutStartMarker = options.timeoutStartMarker;
        let markerBuffer = '';
        let timeoutStarted = !timeoutStartMarker;
        if (timeoutStartMarker) {
            armTimeout(options.timeoutStartTimeout ?? 10_000);
        } else {
            armTimeout(options.timeout);
        }

        child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
            if (!timeoutStartMarker || timeoutStarted) return;
            markerBuffer += chunk;
            if (markerBuffer.includes(timeoutStartMarker)) {
                timeoutStarted = true;
                if (timeout !== null) clearTimeout(timeout);
                timeout = null;
                armTimeout(options.timeout);
                return;
            }
            markerBuffer = markerBuffer.slice(-Math.max(0, timeoutStartMarker.length - 1));
        });
        child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
            stderr += chunk;
        });

        const finish = (result: WorkspaceCommandResult) => {
            if (timeout !== null) clearTimeout(timeout);
            resolve(result);
        };

        child.on('error', (error) => finish({ error, status: null, stderr }));
        child.on('close', (status) => {
            if (!timedOut) {
                finish({ status, stderr });
                return;
            }

            const error = new Error(
                terminationError
                    ? `Workspace command exceeded ${options.timeout} ms; process cleanup failed: ${terminationError.message}`
                    : `Workspace command exceeded ${options.timeout} ms.`
            ) as NodeJS.ErrnoException;
            error.code = 'ETIMEDOUT';
            finish({ error, status, stderr });
        });
    });
}
async function manifest(path: string) {
    return JSON.parse(await readFile(new URL(path, root), 'utf8')) as {
        scripts: Record<string, string>;
        dependencies: Record<string, string>;
    };
}

describe('given the two extracted packages are production workspace dependencies', () => {
    it('user installs Desktop and receives both current workspace packages in the frozen lockfile', async () => {
        const desktop = await manifest('apps/desktop/package.json');
        const lock = parse(await readFile(new URL('pnpm-lock.yaml', root), 'utf8'));
        for (const name of ['agent-core', 'models']) {
            expect(desktop.dependencies[`@touchai/${name}`]).toBe('workspace:*');
            expect(lock.importers['apps/desktop'].dependencies[`@touchai/${name}`].version).toBe(
                `link:../../packages/${name}`
            );
            const pkg = await manifest(`packages/${name}/package.json`);
            for (const [dependency, specifier] of Object.entries(pkg.dependencies)) {
                expect(lock.importers[`packages/${name}`].dependencies[dependency].specifier).toBe(
                    specifier
                );
            }
        }
    });
    it.each(['type:check', 'test:typecheck'])(
        'user runs %s and checks Desktop and both packages without hiding a package failure',
        async (command) => {
            const { scripts } = await manifest('package.json');
            const fixture = await mkdtemp(join(tmpdir(), 'touchai-workspace-types-'));
            const owners = ['models', 'agent-core', 'desktop'];
            try {
                await writeFile(
                    join(fixture, 'pnpm-workspace.yaml'),
                    await readFile(new URL('pnpm-workspace.yaml', root), 'utf8')
                );
                await writeFile(
                    join(fixture, 'package.json'),
                    JSON.stringify({ private: true, scripts: { [command]: scripts[command] } })
                );
                await writeFile(
                    join(fixture, 'record.cjs'),
                    [
                        "const fs = require('node:fs');",
                        "const path = require('node:path');",
                        "const { name } = JSON.parse(fs.readFileSync('package.json', 'utf8'));",
                        "fs.appendFileSync(path.join(__dirname, 'checks.txt'), name + '\\n');",
                        'if (name === process.env.TOUCHAI_TEST_FAIL_OWNER) process.exitCode = 1;',
                    ].join('\n')
                );
                for (const owner of owners) {
                    const path = `${owner === 'desktop' ? 'apps' : 'packages'}/${owner}`;
                    const current = await manifest(`${path}/package.json`);
                    await mkdir(join(fixture, path), { recursive: true });
                    await writeFile(
                        join(fixture, path, 'package.json'),
                        JSON.stringify({
                            name: `@touchai/${owner}`,
                            version: '0.0.0',
                            dependencies: Object.fromEntries(
                                Object.entries(current.dependencies).filter(([, version]) =>
                                    version.startsWith('workspace:')
                                )
                            ),
                            scripts: { [command]: 'node ../../record.cjs' },
                        })
                    );
                }
                const packageManagerCli = process.env.npm_execpath;
                const packageManagerCommand = packageManagerCli ? process.execPath : 'pnpm';
                const packageManagerArgs = packageManagerCli ? [packageManagerCli] : [];
                for (const failure of ['', '@touchai/models', '@touchai/agent-core']) {
                    await writeFile(join(fixture, 'checks.txt'), '');
                    const run = await runWorkspaceCommand(
                        packageManagerCommand,
                        [...packageManagerArgs, 'run', command],
                        {
                            cwd: fixture,
                            timeout: workspaceCommandTimeout,
                            shell: !packageManagerCli && process.platform === 'win32',
                            env: { ...process.env, TOUCHAI_TEST_FAIL_OWNER: failure },
                        }
                    );
                    expect(run.error, run.stderr).toBeUndefined();
                    const checked = (await readFile(join(fixture, 'checks.txt'), 'utf8'))
                        .trim()
                        .split('\n');
                    if (failure) {
                        expect(run.status).toBe(1);
                        expect(checked).toContain(failure);
                        expect(checked).not.toContain('@touchai/desktop');
                    } else {
                        expect(run.status, run.stderr).toBe(0);
                        expect(checked.sort()).toEqual(
                            owners.map((name) => `@touchai/${name}`).sort()
                        );
                    }
                }
            } finally {
                await rm(fixture, { recursive: true, force: true });
            }
        },
        workspaceTestTimeout
    );
    it('user gives a workspace command a child that times out, when the fixture is removed, then releases the child process too', async () => {
        const fixture = await mkdtemp(join(tmpdir(), 'touchai-workspace-timeout-'));
        let childPid = 0;
        const script = [
            "const { spawn } = require('node:child_process');",
            "const { writeFileSync } = require('node:fs');",
            'setTimeout(() => {',
            "  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
            "  writeFileSync('ready', String(child.pid));",
            "  process.stdout.write('fixture-ready\\n');",
            '  setInterval(() => {}, 1000);',
            '}, 1500);',
        ].join('\n');

        try {
            const run = await runWorkspaceCommand(process.execPath, ['-e', script], {
                cwd: fixture,
                timeout: 250,
                timeoutStartMarker: 'fixture-ready',
                timeoutStartTimeout: 5_000,
            });

            expect(run.error?.code).toBe('ETIMEDOUT');
            const ready = await readFile(join(fixture, 'ready'), 'utf8').catch(() => null);
            expect(ready).not.toBeNull();
            childPid = Number(ready);
            expect(() => process.kill(childPid, 0)).toThrow();
        } finally {
            if (childPid > 0) {
                try {
                    terminateChildProcessTree(childPid);
                } catch {
                    // The child may already have exited after the timeout assertion.
                }
            }
            await rm(fixture, { recursive: true, force: true });
        }
    }, 10_000);
    it.each([
        'packages/agent-core/src/create.ts',
        'packages/models/src/providers/openai.ts',
        'tooling/architecture/check.mjs',
        'tests/ci/architecture/repository.test.ts',
    ])('user changes %s and receives required Desktop validation', async (filename) => {
        const result = await runClassifier('ci.yml', {
            eventName: 'pull_request',
            pullRequestNumber: 710,
            payload: { pull_request: { number: 710, changed_files: 1 } },
            listFilePages: [[{ status: 'modified', filename }]],
        });
        expect(result.outputs).toMatchObject({ docs_only: 'false', desktop_changed: 'true' });
    });
    it('user runs required CI and checks the actual repository graph before the architecture fixtures', () => {
        const workflow = readWorkflow('ci.yml');
        const steps = workflow.jobs['ci-tests']!.steps;
        const gate = steps.findIndex((step) => step.run === 'pnpm check:architecture');
        const tests = steps.findIndex((step) => step.run === 'pnpm test:ci');
        expect(gate).toBeGreaterThan(-1);
        expect(gate).toBeLessThan(tests);
    });
    it.each([
        ['area:agent-service', 'packages/agent-core/src/index.ts'],
        ['area:agent-service', 'packages/models/src/providers/openai.ts'],
        ['area:agent-service', 'apps/desktop/src/modules/agent/contracts/history.ts'],
        ['area:mcp', 'apps/desktop/src/modules/tools/mcp/create.io.ts'],
    ])('user sees the existing %s area label when changing %s', async (area, filename) => {
        const rules = parse(await readFile(new URL('.github/labeler.yml', root), 'utf8')) as Record<
            string,
            { 'changed-files': { 'any-glob-to-any-file': string[] }[] }[]
        >;
        const patterns = rules[area]?.flatMap((rule) =>
            rule['changed-files'].flatMap((match) => match['any-glob-to-any-file'])
        );
        expect(patterns?.some((pattern) => posix.matchesGlob(filename, pattern))).toBe(true);
    });
    it(
        'user receives coverage for executed and untouched code in Desktop and both packages when running frontend checks',
        async () => {
            const base = (await import('../../../apps/desktop/vitest.config')).default;
            // A Windows 8.3 short name such as `ADMINI~1` in the temp root corrupts
            // Vite's resolution of the fixture's relative setup file.
            const fixture = await realpath(
                await mkdtemp(join(tmpdir(), 'touchai-workspace-coverage-'))
            );
            const desktop = join(fixture, 'apps/desktop');
            const owners = [
                desktop,
                join(fixture, 'packages/agent-core'),
                join(fixture, 'packages/models'),
            ];
            try {
                for (const owner of owners) {
                    await mkdir(join(owner, 'src'), { recursive: true });
                    await mkdir(join(owner, 'tests'), { recursive: true });
                    for (const name of ['used', 'untouched']) {
                        await writeFile(
                            join(owner, 'src', `${name}.ts`),
                            'export const value = () => 11;\n'
                        );
                    }
                    await writeFile(
                        join(owner, 'tests/value.test.ts'),
                        [
                            "import { value } from '../src/used';",
                            "it('user reads the value from this owner', () => expect(value()).toBe(11));",
                        ].join('\n')
                    );
                }
                await mkdir(join(desktop, 'tests/setup'));
                await writeFile(join(desktop, 'tests/setup/vitest.ts'), 'export {};\n');
                await symlink(
                    fileURLToPath(new URL('apps/desktop/node_modules', root)),
                    join(desktop, 'node_modules'),
                    'junction'
                );
                const config = join(fixture, 'vitest.config.mjs');
                const reportsDirectory = join(fixture, 'report');
                await writeFile(
                    config,
                    `export default ${JSON.stringify({
                        root: desktop,
                        cacheDir: join(fixture, 'cache'),
                        test: {
                            globals: true,
                            projects: base.test?.projects,
                            coverage: {
                                ...base.test?.coverage,
                                reportsDirectory,
                                reporter: ['json'],
                            },
                        },
                    })};\n`
                );
                const cli = fileURLToPath(
                    new URL('vitest.mjs', import.meta.resolve('vitest/package.json'))
                );
                const run = spawnSync(
                    process.execPath,
                    [
                        cli,
                        'run',
                        '--config',
                        config,
                        '--configLoader',
                        'runner',
                        '--coverage',
                        '--maxWorkers=1',
                        '--no-file-parallelism',
                    ],
                    { cwd: desktop, encoding: 'utf8', timeout: workspaceCommandTimeout }
                );
                expect(run.error).toBeUndefined();
                expect(run.status, run.stderr).toBe(1);
                expect(run.stderr).toMatch(
                    /Coverage for lines \(50%\) does not meet global threshold/
                );
                const report: Record<string, { s: Record<string, number> }> = JSON.parse(
                    await readFile(join(reportsDirectory, 'coverage-final.json'), 'utf8')
                );
                const statements = new Map(
                    Object.entries(report).map(([path, entry]) => [
                        resolve(path),
                        Object.values(entry.s),
                    ])
                );
                for (const owner of owners) {
                    for (const name of ['used', 'untouched']) {
                        const counts = statements.get(join(owner, 'src', `${name}.ts`)) ?? [];
                        expect(counts.length).toBeGreaterThan(0);
                        expect(
                            counts.every((count) => (name === 'used' ? count > 0 : count === 0))
                        ).toBe(true);
                    }
                }
            } finally {
                await rm(fixture, { recursive: true, force: true });
            }
        },
        workspaceTestTimeout
    );
});
