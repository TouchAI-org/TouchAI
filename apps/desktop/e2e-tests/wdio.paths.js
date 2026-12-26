import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const productConfig = JSON.parse(
    readFileSync(path.resolve(currentDirectory, '../product.json'), 'utf8')
);
const windowsMainExe = productConfig.packaging.mainExe;
const unixMainExe = windowsMainExe.replace(/\.exe$/i, '');

export function resolveE2eDriverPorts(env = process.env) {
    const port = Number(env.TOUCHAI_E2E_DRIVER_PORT ?? 4444);
    const nativePort = Number(env.TOUCHAI_E2E_NATIVE_DRIVER_PORT ?? 4445);
    if (
        [port, nativePort].some(
            (value) => !Number.isInteger(value) || value < 1 || value > 65535
        ) ||
        port === nativePort
    ) {
        throw new Error('The E2E drivers require distinct TCP ports between 1 and 65535.');
    }
    return { port, nativePort };
}

export function resolveE2eRuntimeDirectory(repoRoot, env = process.env) {
    const directory = path.resolve(
        repoRoot,
        env.TOUCHAI_E2E_RUNTIME_ROOT?.trim() || '.e2e-runtime'
    );
    const checkoutRelativePath = path.relative(directory, path.resolve(repoRoot));
    const containsCheckout =
        !path.isAbsolute(checkoutRelativePath) &&
        checkoutRelativePath !== '..' &&
        !checkoutRelativePath.startsWith(`..${path.sep}`);
    if (directory === path.parse(directory).root || containsCheckout) {
        throw new Error(
            'The E2E runtime must be a dedicated directory, not a drive, checkout root or checkout ancestor.'
        );
    }
    return directory;
}

export function resolveE2eCargoProfile(env = process.env) {
    const profile = env.TOUCHAI_E2E_CARGO_PROFILE?.trim();
    return profile || undefined;
}

export function resolveE2eAppBinaryDirectory(env = process.env) {
    return resolveE2eCargoProfile(env) ?? 'debug';
}

export function resolveE2eAppBinaryPath(
    targetDirectory,
    platform = process.platform,
    env = process.env
) {
    return path.resolve(
        targetDirectory,
        resolveE2eAppBinaryDirectory(env),
        platform === 'win32' ? windowsMainExe : unixMainExe
    );
}

export function resolveTauriBuildArgs(env = process.env) {
    const profile = resolveE2eCargoProfile(env);
    if (profile === 'release') return ['tauri', 'build', '--no-bundle'];

    const args = ['tauri', 'build', '--debug', '--no-bundle'];
    if (profile) {
        args.push('--', '--profile', profile);
    }

    return args;
}
