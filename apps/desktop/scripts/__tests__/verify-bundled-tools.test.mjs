import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
    copyDeclaredFiles,
    isSafeRelativePath,
    parseManifest,
    sha256File,
    undeclaredFiles,
    verifyFiles,
} from '../ci/verify-bundled-tools.mjs';

function makeRoot(t) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'touchai-bundled-tools-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    return root;
}

function stageFixture(t, files) {
    const root = makeRoot(t);
    const entries = Object.entries(files).map(([relativePath, content]) => {
        const filePath = path.join(root, relativePath);
        mkdirSync(path.dirname(filePath), { recursive: true });
        writeFileSync(filePath, content);
        return { path: relativePath, sha256: sha256File(filePath) };
    });

    return { root, entries };
}

test('accepts a manifest whose entries are safe relative paths', () => {
    const manifest = parseManifest(
        JSON.stringify({
            target: 'x86_64-pc-windows-msvc',
            files: [
                { path: 'rg.exe', sha256: 'a'.repeat(64) },
                { path: 'native-host/touchai-native-host.exe', sha256: 'b'.repeat(64) },
            ],
        })
    );

    assert.equal(manifest.target, 'x86_64-pc-windows-msvc');
    assert.deepEqual(
        manifest.files.map((file) => file.path),
        ['rg.exe', 'native-host/touchai-native-host.exe']
    );
});

test('rejects a manifest that cannot name a packaged file', () => {
    const digest = 'c'.repeat(64);
    const reject = (files, message) =>
        assert.throws(() => parseManifest(JSON.stringify({ target: 't', files })), message);

    reject([{ path: '../escaped', sha256: digest }], /unsafe path/);
    reject([{ path: 'nested/../../escaped', sha256: digest }], /unsafe path/);
    reject([{ path: path.join(process.cwd(), 'rg.exe'), sha256: digest }], /unsafe path/);
    reject([{ path: 'rg.exe', sha256: 'nope' }], /SHA256/);
    reject([{ path: 'rg.exe' }], /SHA256/);
    reject([{ path: '', sha256: digest }], /unsafe path/);
    reject(
        [
            { path: 'rg.exe', sha256: digest },
            { path: 'rg.exe', sha256: digest },
        ],
        /twice/
    );
    assert.throws(() => parseManifest(JSON.stringify({ target: 't' })), /files array/);
    assert.throws(() => parseManifest(JSON.stringify({ files: [] })), /no target/);
});

test('isSafeRelativePath accepts only plain relative segments', () => {
    assert.equal(isSafeRelativePath('native-host/host.exe'), true);
    assert.equal(isSafeRelativePath('./rg'), false);
    assert.equal(isSafeRelativePath('rg/'), false);
    assert.equal(isSafeRelativePath('/rg'), false);
    assert.equal(isSafeRelativePath('\\\\server\\share\\rg'), false);
    assert.equal(isSafeRelativePath(''), false);
});

test('verifies the staged bytes against the build manifest', (t) => {
    const { root, entries } = stageFixture(t, {
        'rg.exe': 'rg bytes',
        'native-host/host': 'host bytes',
    });

    assert.deepEqual(verifyFiles({ root, files: entries, label: 'stage' }), []);

    writeFileSync(path.join(root, 'rg.exe'), 'tampered');
    const problems = verifyFiles({ root, files: entries, label: 'stage' });

    assert.equal(problems.length, 1);
    assert.match(problems[0], /stage: rg\.exe has digest .* expected/);
});

test('reports missing and non regular packaged files', (t) => {
    const { root, entries } = stageFixture(t, { 'rg.exe': 'rg bytes' });
    mkdirSync(path.join(root, 'rtk'));

    const problems = verifyFiles({
        root,
        files: [
            ...entries,
            { path: 'rtk', sha256: 'd'.repeat(64) },
            { path: 'gone.exe', sha256: 'e'.repeat(64) },
        ],
        label: 'bundle',
    });

    assert.equal(problems.length, 2);
    assert.match(problems.join('\n'), /bundle: rtk is not a regular file/);
    assert.match(problems.join('\n'), /bundle: gone\.exe is missing/);
});

test('refuses a stage holding a file the build never declared', (t) => {
    const { root, entries } = stageFixture(t, {
        'rg.exe': 'rg bytes',
        'legacy-tool.exe': 'stale bytes',
        'native-host/host': 'host bytes',
    });
    const declared = entries.filter((file) => file.path !== 'legacy-tool.exe');

    assert.deepEqual(undeclaredFiles({ stageDir: root, files: entries }), []);
    assert.deepEqual(undeclaredFiles({ stageDir: root, files: declared }), ['legacy-tool.exe']);
});

test('copies only the declared files into an empty destination', (t) => {
    const { root, entries } = stageFixture(t, {
        'rg.exe': 'rg bytes',
        'native-host/host': 'host bytes',
    });
    writeFileSync(path.join(root, 'undocumented.dll'), 'not ours');
    const destination = mkDestination(t, root);

    const copied = copyDeclaredFiles({ stageDir: root, destination, files: entries });

    assert.deepEqual(copied.sort(), ['native-host/host', 'rg.exe']);
    assert.deepEqual(verifyFiles({ root: destination, files: entries, label: 'copied' }), []);
    assert.equal(readFileSync(path.join(destination, 'rg.exe'), 'utf8'), 'rg bytes');
    assert.equal(existsSync(path.join(destination, 'undocumented.dll')), false);
    assert.throws(
        () => copyDeclaredFiles({ stageDir: root, destination, files: entries }),
        /not empty/
    );
});

// The destination sits outside the fixture root, so it needs its own registered removal.
function mkDestination(t, root) {
    const destination = path.join(path.dirname(root), `${path.basename(root)}-pack`);
    t.after(() => rmSync(destination, { recursive: true, force: true }));
    return destination;
}
