import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import {
    findOptionValue,
    hasOption,
    planTauriRun,
    replaceOptionValue,
    resolveProfileDir,
    resolveStage,
    resolveTargetRoot,
} from '../run-tauri.mjs';

const desktopDir = path.join(path.sep, 'repo', 'apps', 'desktop');
const repoRoot = path.join(path.sep, 'repo');
const srcTauriDir = path.join(desktopDir, 'src-tauri');

function plan(argv, env = {}) {
    return planTauriRun({ argv, desktopDir, repoRoot, env });
}

// Reads the mapping the wrapper generated. A fragment placed after `--` is invisible
// here, which is exactly the failure this lookup is meant to catch.
function generatedConfig(args) {
    const separator = args.indexOf('--');
    const index = args.lastIndexOf('--config', separator === -1 ? args.length - 1 : separator);

    assert.notEqual(index, -1, 'the wrapper must add a config fragment before the separator');
    return JSON.parse(args[index + 1]);
}

function defaultArtifactsRoot() {
    return path.join(
        path.resolve(path.dirname(repoRoot), `${path.basename(repoRoot)}-artifacts`),
        'rust-target',
        'target'
    );
}

test('forwards a command that needs no staged tools', () => {
    const result = plan(['info', '--help']);

    assert.deepEqual(result.args, ['info', '--help']);
    assert.equal(result.env.CARGO_TARGET_DIR, undefined);
});

test('maps the release stage of the default artifacts root onto tools', () => {
    const result = plan(['build']);
    const [key, target] = Object.entries(generatedConfig(result.args).bundle.resources)[0];

    assert.equal(target, 'tools/');
    assert.equal(
        key,
        path
            .relative(
                srcTauriDir,
                path.join(defaultArtifactsRoot(), 'release', 'bundled-resources', 'tools')
            )
            .split(path.sep)
            .join('/')
    );
    assert.ok(!path.isAbsolute(key), 'the resources key must stay relative');
});

test('keeps the caller config fragments ahead of the generated one', () => {
    const argv = ['build', '--config', '{"version":"1.2.3"}', '--config', 'overrides.json', '--ci'];
    const result = plan(argv);

    assert.deepEqual(result.args.slice(0, argv.length), argv);
    assert.equal(
        result.args
            .map((arg, index) => (arg === '--config' ? result.args[index + 1] : null))
            .filter(Boolean).length,
        3
    );
    assert.ok(result.args.includes('{"version":"1.2.3"}'));
    assert.ok(result.args.includes('overrides.json'));
    assert.equal(result.args.filter((arg) => arg === '--config').length, 3);
});

test('keeps the generated config on the CLI side of the cargo separator', () => {
    const argv = ['dev', '--config', '{"build":{"devUrl":"http://localhost:1"}}', '--', '--ci'];
    const result = plan(argv, {});
    const separator = result.args.indexOf('--');

    assert.ok(separator > 0, 'the cargo separator must survive');
    assert.deepEqual(result.args.slice(separator), ['--', '--ci']);
    assert.deepEqual(generatedConfig(result.args).bundle.resources, {
        [path.relative(srcTauriDir, result.toolsDir).split(path.sep).join('/')]: 'tools/',
    });
    assert.ok(
        result.args.indexOf('{"build":{"devUrl":"http://localhost:1"}}') < separator - 2,
        'the caller fragment keeps its place ahead of the generated one'
    );
    assert.equal(result.args.indexOf('--config'), argv.indexOf('--config'));
});

test('follows the target triple and the cargo profile directory', () => {
    const triple = plan(['build', '--target', 'aarch64-apple-darwin']);
    assert.ok(
        triple.toolsDir.endsWith(
            path.join('aarch64-apple-darwin', 'release', 'bundled-resources', 'tools')
        )
    );

    const profile = plan(['dev', '--', '--profile=ci-check']);
    assert.ok(profile.toolsDir.endsWith(path.join('ci-check', 'bundled-resources', 'tools')));
    assert.deepEqual(profile.args.slice(profile.args.indexOf('--')), [
        '--',
        '--profile=ci-check',
    ]);

    assert.equal(
        resolveProfileDir({
            command: 'bundle',
            flags: ['--debug'],
            cargoArgs: ['--profile', 'ignored'],
        }),
        'debug'
    );
});

test('resolves the profile the installed CLI resolves', () => {
    assert.equal(resolveProfileDir({ command: 'build', flags: [], cargoArgs: [] }), 'release');
    assert.equal(
        resolveProfileDir({ command: 'build', flags: ['--debug'], cargoArgs: [] }),
        'debug'
    );
    assert.equal(resolveProfileDir({ command: 'build', flags: ['-d'], cargoArgs: [] }), 'debug');
    assert.equal(resolveProfileDir({ command: 'dev', flags: [], cargoArgs: [] }), 'debug');
    assert.equal(
        resolveProfileDir({ command: 'dev', flags: ['--release'], cargoArgs: [] }),
        'release'
    );
    assert.equal(
        resolveProfileDir({ command: 'build', flags: [], cargoArgs: ['--profile', 'dev'] }),
        'debug'
    );
    assert.equal(
        resolveProfileDir({ command: 'build', flags: [], cargoArgs: ['--profile', 'dist'] }),
        'dist'
    );
});

test('reads option forms without confusing longer flags', () => {
    assert.equal(findOptionValue(['--target', 'a'], '--target', '-t'), 'a');
    assert.equal(findOptionValue(['--target=b'], '--target', '-t'), 'b');
    assert.equal(findOptionValue(['-t', 'c'], '--target', '-t'), 'c');
    assert.equal(findOptionValue(['--target-dir', 'd'], '--target', '-t'), null);
    assert.equal(findOptionValue(['--target-dir', 'd'], '--target-dir'), 'd');
    assert.equal(hasOption(['--no-target'], '--target', '-t'), false);
    assert.equal(findOptionValue(['--target'], '--target', '-t'), null);
});

test('rewrites every target directory token and leaves a dangling one alone', () => {
    assert.deepEqual(
        replaceOptionValue(['--target-dir', 'a', '--jobs', '4', '--target-dir=b'], '--target-dir', '/abs'),
        ['--target-dir', '/abs', '--jobs', '4', '--target-dir=/abs']
    );
    assert.deepEqual(replaceOptionValue(['--target-dir'], '--target-dir', '/abs'), ['--target-dir']);
});

test('honours an explicit target directory and the artifacts root override', () => {
    const explicit = resolveTargetRoot({
        env: { CARGO_TARGET_DIR: path.resolve(path.sep, 'prebuilt') },
        srcTauriDir,
        repoRoot,
    });
    assert.equal(explicit, path.resolve(path.sep, 'prebuilt'));

    const root = resolveTargetRoot({
        env: { TOUCHAI_RUST_ARTIFACTS_ROOT: path.resolve(path.sep, 'artifacts') },
        srcTauriDir,
        repoRoot,
    });
    assert.equal(root, path.resolve(path.sep, 'artifacts', 'rust-target', 'target'));

    const passed = resolveTargetRoot({
        cargoTargetDir: 'elsewhere',
        env: {},
        srcTauriDir,
        repoRoot,
    });
    assert.equal(passed, path.resolve(srcTauriDir, 'elsewhere'));
});

test('resolves cargo paths the way cargo would from src-tauri', () => {
    const relative = plan(['build', '--', '--target-dir', 'out/prebuilt']);
    assert.equal(relative.env.CARGO_TARGET_DIR, path.resolve(srcTauriDir, 'out/prebuilt'));
    assert.deepEqual(relative.args.slice(relative.args.indexOf('--')), [
        '--',
        '--target-dir',
        path.resolve(srcTauriDir, 'out/prebuilt'),
    ]);

    const inline = plan(['build', '--', '--target-dir=other']);
    assert.equal(inline.args.at(-1), `--target-dir=${path.resolve(srcTauriDir, 'other')}`);

    const envRelative = plan(['build'], { CARGO_TARGET_DIR: path.join('build out', '中文') });
    assert.equal(
        envRelative.env.CARGO_TARGET_DIR,
        path.resolve(srcTauriDir, 'build out', '中文')
    );
    assert.ok(
        envRelative.toolsDir.includes(path.join('build out', '中文')),
        'the stage has to follow the resolved target root'
    );

    const spaced = plan([
        'build',
        '--',
        '--target-dir',
        path.resolve(path.sep, 'space dir', 'rg'),
    ]);
    assert.equal(spaced.env.CARGO_TARGET_DIR, path.resolve(path.sep, 'space dir', 'rg'));
    assert.equal(spaced.args.at(-1), path.resolve(path.sep, 'space dir', 'rg'));
});

test('names a repo external default target root for the app and the host', () => {
    const result = plan(['build']);
    const expected = defaultArtifactsRoot();

    assert.equal(result.env.CARGO_TARGET_DIR, expected);
    // tauri-utils only treats a binary as a Cargo output binary when the component
    // above the profile is literally named `target`.
    assert.equal(path.basename(expected), 'target');
    assert.equal(
        result.env.TOUCHAI_NATIVE_HOST_TARGET_DIR,
        path.join(path.dirname(expected), 'native-host-target')
    );
    assert.ok(!result.env.CARGO_TARGET_DIR.includes(`${path.sep}src-tauri`));
});

test('keeps an explicit native-host target root out of the app root', () => {
    const hostDir = path.resolve(path.sep, 'host-cache');
    const result = plan(['build'], { TOUCHAI_NATIVE_HOST_TARGET_DIR: hostDir });

    assert.equal(result.env.TOUCHAI_NATIVE_HOST_TARGET_DIR, hostDir);
    assert.ok(!result.env.CARGO_TARGET_DIR.includes('host-cache'));

    const relative = plan(['build'], { TOUCHAI_NATIVE_HOST_TARGET_DIR: 'host out' });
    assert.equal(
        relative.env.TOUCHAI_NATIVE_HOST_TARGET_DIR,
        path.resolve(srcTauriDir, 'host out')
    );

    const blank = plan(['build'], { TOUCHAI_NATIVE_HOST_TARGET_DIR: '   ' });
    assert.equal(
        blank.env.TOUCHAI_NATIVE_HOST_TARGET_DIR,
        path.join(path.dirname(blank.env.CARGO_TARGET_DIR), 'native-host-target')
    );
});

test('refuses a host target root that is the app target root', () => {
    const appRoot = defaultArtifactsRoot();

    assert.throws(
        () => plan(['build'], { TOUCHAI_NATIVE_HOST_TARGET_DIR: appRoot }),
        /app Cargo target root/
    );
    assert.throws(
        () =>
            plan(['build'], {
                TOUCHAI_NATIVE_HOST_TARGET_DIR: path.join(appRoot, 'host', '..', '.'),
            }),
        /app Cargo target root/,
        'dot segments may not hide the same directory'
    );
    assert.throws(
        () =>
            plan(['build'], {
                CARGO_TARGET_DIR: path.join('build out', 'target'),
                TOUCHAI_NATIVE_HOST_TARGET_DIR: path.join('./build out', '.', 'target', ''),
            }),
        /app Cargo target root/,
        'a relative host root means src-tauri, the cargo working directory'
    );

    const cased = appRoot.replace('rust-target', 'RUST-TARGET');
    if (path.sep === '\\') {
        assert.throws(
            () => plan(['build'], { TOUCHAI_NATIVE_HOST_TARGET_DIR: cased }),
            /app Cargo target root/,
            'Windows treats the two spellings as one directory'
        );
    } else {
        assert.notEqual(path.relative(cased, appRoot), '', 'POSIX keeps the case split');
    }

    const sibling = path.join(path.dirname(appRoot), 'native-host-target');
    const kept = plan(['build'], { TOUCHAI_NATIVE_HOST_TARGET_DIR: sibling });
    assert.equal(kept.env.TOUCHAI_NATIVE_HOST_TARGET_DIR, sibling);
});

test('refuses a stage the bundler cannot address relatively', () => {
    const srcTauriInsideStage = path.join(path.sep, 'a', 'bundled-resources', 'tools');

    assert.throws(
        () =>
            resolveStage({
                srcTauriDir: srcTauriInsideStage,
                targetRoot: path.join(path.sep, 'a'),
                triple: null,
                profileDir: '.',
            }),
        /relative path/
    );
});
