import { existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import crossSpawn from 'cross-spawn';

const DEFAULT_ATTEMPTS = 3;
const DEFAULT_DELAY_MS = 30_000;
const DEFAULT_MAX_OUTPUT_TAIL_BYTES = 128 * 1024;
const DEFAULT_PATHEXT = ['.COM', '.EXE', '.BAT', '.CMD'];

const TRANSIENT_RELEASE_DOWNLOAD_PATTERNS = [
    /\bhttp status:\s*50[234]\b/i,
    /\bstatus code:?\s*50[234]\b/i,
    /\bStatus\(50[234]\b/i,
    /\b50[234]\s+Gateway\b/i,
    /\bGateway Time-out\b/i,
    /\bECONNRESET\b/i,
    /\bETIMEDOUT\b/i,
    /\bEAI_AGAIN\b/i,
    /\bconnection timed out\b/i,
    /\bnetwork timeout\b/i,
    /\btimed out reading response\b/i,
    /\btls connection init failed\b/i,
    /\bconnection failed\b/i,
    /\bnetwork error\b/i,
    /\bdns failed\b/i,
];

function parsePositiveInteger(value, fallback, label) {
    if (value === undefined || value === null || value === '') {
        return fallback;
    }

    const parsed = Number.parseInt(value, 10);
    if (!Number.isFinite(parsed) || parsed < 1) {
        throw new Error(`${label} must be a positive integer.`);
    }

    return parsed;
}

function sleep(ms) {
    if (ms <= 0) {
        return Promise.resolve();
    }

    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}

function appendOutputTail(outputTail, chunk, maxTailBytes) {
    const nextOutput = `${outputTail}${chunk}`;
    if (Buffer.byteLength(nextOutput, 'utf8') <= maxTailBytes) {
        return nextOutput;
    }

    return Buffer.from(nextOutput, 'utf8').subarray(-maxTailBytes).toString('utf8');
}

export function isTransientReleaseDownloadError(output) {
    return TRANSIENT_RELEASE_DOWNLOAD_PATTERNS.some((pattern) => pattern.test(output));
}

// cross-spawn runs a bare command name through cmd.exe, which resolves the name
// again from PATH and then executes whatever shim it finds. Windows runners keep
// several pnpm layouts on PATH, and a shim such as `pnpm.CMD` can reference its
// entry point with a relative path that only resolves from the shim directory. A
// bare name therefore lets the child resolve against its own working directory
// instead: the Windows release build failed with
// `Cannot find module 'D:\\a\\<repo>\\apps\\global\\v11\\<hash>\\node_modules\\pnpm\\bin\\pnpm.cjs'`.
// Resolving the command to an absolute shim path first keeps cmd.exe in charge of
// the shim directory, so `%~dp0` and relative targets expand correctly.
export function resolveWindowsCommand(command, options = {}) {
    const platform = options.platform ?? process.platform;
    if (platform !== 'win32') {
        return command;
    }

    if (!command || /[\\/]/.test(command)) {
        return command;
    }

    const env = options.env ?? process.env;
    const exists = options.exists ?? existsSync;
    const pathValue = env.PATH ?? env.Path ?? '';
    const directories = pathValue.split(delimiter).filter(Boolean);
    const declaredExtensions = (env.PATHEXT ?? '')
        .split(';')
        .map((extension) => extension.trim())
        .filter(Boolean);
    const extensions = [...declaredExtensions];
    for (const extension of DEFAULT_PATHEXT) {
        const isDeclared = declaredExtensions.some(
            (declared) => declared.toUpperCase() === extension
        );
        if (!isDeclared) {
            extensions.push(extension);
        }
    }

    for (const directory of directories) {
        for (const extension of extensions) {
            const candidate = join(directory, `${command}${extension}`);
            if (exists(candidate)) {
                return candidate;
            }
        }

        // Extensionless scripts exist for POSIX shells sharing the same bin
        // directory; they can only run after the Windows shims above.
        const bareCandidate = join(directory, command);
        if (exists(bareCandidate)) {
            return bareCandidate;
        }
    }

    return command;
}

export function spawnReleaseCommand(command, args, options = {}) {
    return new Promise((resolve) => {
        const maxTailBytes = options.maxTailBytes ?? DEFAULT_MAX_OUTPUT_TAIL_BYTES;
        let outputTail = '';
        // cross-spawn resolves Windows command shims and escapes arguments for
        // cmd.exe, so `--config '{"version":"1.2.3"}'` reaches the child intact.
        const child = crossSpawn(resolveWindowsCommand(command, options), args, {
            cwd: options.cwd,
            env: options.env,
            stdio: ['inherit', 'pipe', 'pipe'],
        });

        child.stdout.on('data', (chunk) => {
            outputTail = appendOutputTail(outputTail, chunk.toString(), maxTailBytes);
            process.stdout.write(chunk);
        });

        child.stderr.on('data', (chunk) => {
            outputTail = appendOutputTail(outputTail, chunk.toString(), maxTailBytes);
            process.stderr.write(chunk);
        });

        child.on('error', (error) => {
            outputTail = appendOutputTail(outputTail, `${error.message}\n`, maxTailBytes);
            process.stderr.write(`${error.message}\n`);
            resolve({ status: 1, output: outputTail });
        });

        child.on('close', (code, signal) => {
            if (typeof code === 'number') {
                resolve({ status: code, output: outputTail });
                return;
            }

            outputTail = appendOutputTail(
                outputTail,
                `Command terminated by signal ${signal ?? 'unknown'}.\n`,
                maxTailBytes
            );
            resolve({ status: 1, output: outputTail });
        });
    });
}

export async function runReleaseCommandWithRetry(command, args, options) {
    const attempts = options.attempts;
    const delayMs = options.delayMs;
    const log = options.log ?? console.warn;
    const spawnCommand =
        options.spawnCommand ??
        ((nextCommand, nextArgs) =>
            spawnReleaseCommand(nextCommand, nextArgs, {
                cwd: options.cwd,
                env: options.env,
                maxTailBytes: options.maxTailBytes,
            }));

    for (let attempt = 1; attempt <= attempts; attempt += 1) {
        const result = await spawnCommand(command, args);
        if (result.status === 0) {
            return 0;
        }

        const canRetry = attempt < attempts && isTransientReleaseDownloadError(result.output ?? '');
        if (!canRetry) {
            return result.status;
        }

        log(
            `Release command failed with a transient download error. Retrying attempt ${
                attempt + 1
            }/${attempts} in ${delayMs}ms.`
        );
        await sleep(delayMs);
    }

    return 1;
}

function parseArgs(argv) {
    const separatorIndex = argv.indexOf('--');
    const commandArgs = separatorIndex >= 0 ? argv.slice(separatorIndex + 1) : argv;
    const [command, ...args] = commandArgs;

    if (!command) {
        throw new Error('Usage: node scripts/ci/retry-release-command.mjs -- <command> [...args]');
    }

    return { command, args };
}

async function main() {
    const { command, args } = parseArgs(process.argv.slice(2));
    const status = await runReleaseCommandWithRetry(command, args, {
        attempts: parsePositiveInteger(
            process.env.TOUCHAI_RELEASE_COMMAND_ATTEMPTS,
            DEFAULT_ATTEMPTS,
            'TOUCHAI_RELEASE_COMMAND_ATTEMPTS'
        ),
        delayMs: parsePositiveInteger(
            process.env.TOUCHAI_RELEASE_COMMAND_RETRY_DELAY_MS,
            DEFAULT_DELAY_MS,
            'TOUCHAI_RELEASE_COMMAND_RETRY_DELAY_MS'
        ),
        maxTailBytes: parsePositiveInteger(
            process.env.TOUCHAI_RELEASE_COMMAND_OUTPUT_TAIL_BYTES,
            DEFAULT_MAX_OUTPUT_TAIL_BYTES,
            'TOUCHAI_RELEASE_COMMAND_OUTPUT_TAIL_BYTES'
        ),
        cwd: process.cwd(),
        env: process.env,
    });

    process.exit(status);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((error) => {
        console.error(error.message ?? error);
        process.exit(1);
    });
}
