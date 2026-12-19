import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The commands whose build script needs the staged tools directory. Any other
// subcommand is handed to the CLI untouched.
const BUNDLED_COMMANDS = new Set(['build', 'dev', 'bundle']);
// Must match STAGE_DIR_NAME / TOOLS_DIR_NAME in src-tauri/build.rs.
const STAGE_DIR_NAME = 'bundled-resources';
const TOOLS_DIR_NAME = 'tools';
const TOOLS_RESOURCE_TARGET = 'tools/';
const NATIVE_HOST_TARGET_DIR_NAME = 'native-host-target';
const NATIVE_HOST_TARGET_DIR_ENV = 'TOUCHAI_NATIVE_HOST_TARGET_DIR';
const CLI_PACKAGE = '@tauri-apps/cli';

function splitPassThrough(argv) {
    const separator = argv.indexOf('--');

    if (separator === -1) {
        return { flags: argv, separator: false, cargoArgs: [] };
    }

    return {
        flags: argv.slice(0, separator),
        separator: true,
        cargoArgs: argv.slice(separator + 1),
    };
}

function optionToken(token, long, short) {
    if (token === long || token === short) {
        return { inline: null, takesValue: true };
    }
    if (token.startsWith(`${long}=`)) {
        return { inline: token.slice(long.length + 1), takesValue: true };
    }
    if (short && token.startsWith(`${short}=`)) {
        return { inline: token.slice(short.length + 1), takesValue: true };
    }
    return null;
}

export function hasOption(argv, long, short) {
    return argv.some((token) => optionToken(token, long, short) !== null);
}

export function findOptionValue(argv, long, short) {
    for (let index = 0; index < argv.length; index += 1) {
        const match = optionToken(argv[index], long, short);
        if (!match) {
            continue;
        }
        if (match.inline !== null) {
            return match.inline;
        }
        return argv[index + 1] ?? null;
    }
    return null;
}

// Rewrites every occurrence because a later cargo flag wins over the earlier one.
export function replaceOptionValue(argv, long, value) {
    const result = [...argv];

    for (let index = 0; index < result.length; index += 1) {
        const token = result[index];
        if (token === long && index + 1 < result.length) {
            result[index + 1] = value;
        } else if (token.startsWith(`${long}=`)) {
            result[index] = `${long}=${value}`;
        }
    }

    return result;
}

// `tauri build`/`dev` have no --profile flag: the CLI reads it from the cargo
// arguments after `--`, falling back to --debug/--release. `bundle` takes none.
export function resolveProfileDir({ command, flags, cargoArgs }) {
    if (command !== 'bundle') {
        const profile = findOptionValue(cargoArgs, '--profile');
        if (profile) {
            return profile === 'dev' ? 'debug' : profile;
        }
    }

    const debug =
        command === 'dev' ? !hasOption(flags, '--release') : hasOption(flags, '--debug', '-d');
    return debug ? 'debug' : 'release';
}

// Cargo and the nested host build resolve their paths against src-tauri, so a relative
// override means the same thing here as it does there, not what this script's cwd says.
export function resolveTargetRoot({ cargoTargetDir, env, srcTauriDir, repoRoot }) {
    const explicit = cargoTargetDir || env.CARGO_TARGET_DIR?.trim();
    if (explicit) {
        return path.resolve(srcTauriDir, explicit);
    }

    const artifactsRoot =
        env.TOUCHAI_RUST_ARTIFACTS_ROOT?.trim() ||
        path.join(path.dirname(repoRoot), `${path.basename(repoRoot)}-artifacts`);

    // The last component must be literally `target`: tauri-utils only recognises a
    // Cargo output directory when `target` names the component above the profile.
    return path.join(path.resolve(srcTauriDir, artifactsRoot), 'rust-target', 'target');
}

// The resources key is relative to src-tauri: an absolute Windows path loses its
// drive prefix inside the bundler, which would silently pick the wrong tree.
export function resolveStage({ srcTauriDir, targetRoot, triple, profileDir }) {
    const toolsDir = path.join(
        targetRoot,
        ...(triple ? [triple] : []),
        profileDir,
        STAGE_DIR_NAME,
        TOOLS_DIR_NAME
    );
    const relative = path.relative(srcTauriDir, toolsDir);

    if (!relative || path.isAbsolute(relative)) {
        throw new Error(
            `The bundled tools stage ${toolsDir} is not reachable from ${srcTauriDir} with a relative path. ` +
                'Point CARGO_TARGET_DIR or TOUCHAI_RUST_ARTIFACTS_ROOT at the drive holding this checkout.'
        );
    }

    return { toolsDir, resourceKey: relative.split(path.sep).join('/') };
}

export function planTauriRun({ argv, desktopDir, repoRoot, env }) {
    const command = argv[0];

    if (!BUNDLED_COMMANDS.has(command)) {
        return { args: [...argv], env: { ...env } };
    }

    const srcTauriDir = path.join(desktopDir, 'src-tauri');
    const { flags, separator, cargoArgs } = splitPassThrough(argv.slice(1));
    const triple = findOptionValue(flags, '--target', '-t');
    const profileDir = resolveProfileDir({ command, flags, cargoArgs });
    const cargoTargetDir = findOptionValue(cargoArgs, '--target-dir');
    const targetRoot = resolveTargetRoot({ cargoTargetDir, env, srcTauriDir, repoRoot });
    const { toolsDir, resourceKey } = resolveStage({
        srcTauriDir,
        targetRoot,
        triple,
        profileDir,
    });
    const requestedHostDir = env[NATIVE_HOST_TARGET_DIR_ENV]?.trim();
    const nativeHostTargetDir = requestedHostDir
        ? path.resolve(srcTauriDir, requestedHostDir)
        : path.join(path.dirname(targetRoot), NATIVE_HOST_TARGET_DIR_NAME);

    // Relative compares case-insensitively on Windows; the build script canonicalises later.
    if (path.relative(nativeHostTargetDir, targetRoot) === '') {
        throw new Error(
            `${NATIVE_HOST_TARGET_DIR_ENV} ${nativeHostTargetDir} is the app Cargo target root: ` +
                'the host build would wait on its package lock.'
        );
    }
    const passthrough = cargoTargetDir
        ? replaceOptionValue(cargoArgs, '--target-dir', targetRoot)
        : cargoArgs;

    return {
        // Last so this mapping wins over an equal key in a caller fragment, and before
        // the separator because everything after it is cargo's, not the CLI's.
        args: [
            command,
            ...flags,
            '--config',
            JSON.stringify({ bundle: { resources: { [resourceKey]: TOOLS_RESOURCE_TARGET } } }),
            ...(separator ? ['--', ...passthrough] : []),
        ],
        env: {
            ...env,
            CARGO_TARGET_DIR: targetRoot,
            TOUCHAI_NATIVE_HOST_TARGET_DIR: nativeHostTargetDir,
        },
        toolsDir,
        profileDir,
        triple,
    };
}

export function resolveCliBin(desktopDir) {
    const require = createRequire(path.join(desktopDir, 'package.json'));
    let manifestPath;

    try {
        manifestPath = require.resolve(`${CLI_PACKAGE}/package.json`);
    } catch {
        throw new Error(
            `${CLI_PACKAGE} is not installed in ${desktopDir}; run the workspace install before invoking tauri.`
        );
    }

    const { bin } = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const entry = typeof bin === 'string' ? bin : bin?.tauri;

    if (!entry) {
        throw new Error(`${CLI_PACKAGE} exposes no tauri bin entry.`);
    }

    const binPath = path.join(path.dirname(manifestPath), entry);
    if (!existsSync(binPath)) {
        throw new Error(`${CLI_PACKAGE} bin entry ${binPath} is missing.`);
    }

    return binPath;
}

function main() {
    const desktopDir = fileURLToPath(new URL('..', import.meta.url));
    const argv = process.argv.slice(2);

    if (argv.length === 0) {
        console.error('Usage: node scripts/run-tauri.mjs <tauri subcommand> [...args]');
        process.exit(1);
    }

    let plan;
    let binPath;

    try {
        plan = planTauriRun({
            argv,
            desktopDir,
            repoRoot: path.resolve(desktopDir, '..', '..'),
            env: process.env,
        });
        binPath = resolveCliBin(desktopDir);
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exit(1);
    }

    const result = spawnSync(process.execPath, [binPath, ...plan.args], {
        cwd: process.cwd(),
        env: plan.env,
        stdio: 'inherit',
    });

    if (result.error) {
        console.error(result.error.message);
        process.exit(1);
    }

    process.exit(typeof result.status === 'number' ? result.status : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main();
}
