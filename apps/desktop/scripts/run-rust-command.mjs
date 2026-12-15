import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

function resolveRepoRoot(cwd) {
    return path.resolve(cwd, '..', '..');
}

function resolveRustArtifactsRoot(repoRoot) {
    const configuredRoot = process.env.TOUCHAI_RUST_ARTIFACTS_ROOT?.trim();

    if (configuredRoot) {
        return path.resolve(configuredRoot);
    }

    // Heavy build output stays outside the repository, matching the tauri wrapper.
    return path.join(path.dirname(repoRoot), `${path.basename(repoRoot)}-artifacts`);
}

function main() {
    const mode = process.argv[2];

    if (mode !== 'check' && mode !== 'test' && mode !== 'clippy') {
        console.error('Usage: node scripts/run-rust-command.mjs <check|test|clippy>');
        process.exit(1);
    }

    const cwd = process.cwd();
    const repoRoot = resolveRepoRoot(cwd);
    const artifactsRoot = resolveRustArtifactsRoot(repoRoot);
    const hostTargetDir = path.join(artifactsRoot, 'rust-target', 'native-host');

    // The standalone host package builds in its own Cargo root, away from the app lock.
    const hostStatus = runCargo(cwd, artifactsRoot, 'native-host', [
        mode,
        '--manifest-path',
        'native-host/Cargo.toml',
        '--locked',
    ]);

    if (hostStatus !== 0) {
        process.exit(hostStatus);
    }

    // CI 环境统一 target 目录，避免 check 和 test 重复编译
    // clippy 复用 check 的产物：两者都只做类型检查，换目录等于整包重编。
    const sharedDir = process.env.CI ? 'ci-check' : mode === 'clippy' ? 'check' : mode;
    const cargoArgs = [mode, '--manifest-path', 'src-tauri/Cargo.toml', '--all-targets'];

    // CI 环境使用 ci-check profile（debug=1, codegen-units=256），加速编译并保留调试信息
    if (process.env.CI) {
        cargoArgs.push('--profile', 'ci-check');
    }

    // 先只拦 correctness 和 suspicious：其余 89 条 warning 分两周清完后整体 -D warnings。
    if (mode === 'clippy') {
        cargoArgs.push('--', '-D', 'clippy::correctness', '-D', 'clippy::suspicious');
    }

    process.exit(
        runCargo(cwd, artifactsRoot, sharedDir, cargoArgs, {
            TOUCHAI_NATIVE_HOST_TARGET_DIR: hostTargetDir,
        })
    );
}

function runCargo(cwd, artifactsRoot, name, cargoArgs, extraEnv = {}) {
    const targetDir = path.join(artifactsRoot, 'rust-target', name);
    const tempDir = path.join(artifactsRoot, 'rust-temp', name);

    mkdirSync(targetDir, { recursive: true });
    mkdirSync(tempDir, { recursive: true });

    const result = spawnSync('cargo', [...cargoArgs, '--target-dir', targetDir], {
        cwd,
        env: {
            ...process.env,
            ...extraEnv,
            CARGO_TARGET_DIR: targetDir,
            TEMP: tempDir,
            TMP: tempDir,
        },
        stdio: 'inherit',
    });

    return typeof result.status === 'number' ? result.status : 1;
}

main();
