import assert from 'node:assert/strict';
import { test } from 'node:test';

import { collectRestartDiagnostics } from './test/support/desktop.js';

test('user gets no restart diagnostics on a platform without the command', () => {
    let called = false;
    const diagnostics = collectRestartDiagnostics({
        platform: 'linux',
        run: () => {
            called = true;
            return { stdout: '{}' };
        },
    });

    assert.equal(diagnostics, null);
    assert.equal(called, false);
});

test('user sees the app processes and the debugging-port owner in the failure', () => {
    const seen = [];
    const payload = { touchai: [{ Id: 42, SessionId: 1 }], port9222: [{ OwningProcess: 42 }] };
    const diagnostics = collectRestartDiagnostics({
        platform: 'win32',
        run: (command, args) => {
            seen.push([command, args]);
            return { stdout: JSON.stringify(payload) };
        },
    });

    assert.deepEqual(diagnostics, payload);
    const [command, args] = seen[0];
    assert.equal(command, 'powershell');
    const script = args.at(-1);
    assert.match(script, /Get-Process -Name TouchAI/);
    assert.match(script, /Get-NetTCPConnection -LocalPort 9222/);
});

test('user is told when the diagnostics command itself failed', () => {
    const diagnostics = collectRestartDiagnostics({
        platform: 'win32',
        run: () => ({ error: new Error('powershell is unavailable') }),
    });

    assert.deepEqual(diagnostics, { error: 'powershell is unavailable' });
});

test('user gets the raw output when it is not JSON', () => {
    const diagnostics = collectRestartDiagnostics({
        platform: 'win32',
        run: () => ({ stdout: 'not json' }),
    });

    assert.deepEqual(diagnostics, { raw: 'not json' });
});

test('user gets nothing when the diagnostics command printed nothing', () => {
    const diagnostics = collectRestartDiagnostics({
        platform: 'win32',
        run: () => ({ stdout: '   ' }),
    });

    assert.equal(diagnostics, null);
});

test('user sees the exit code and stderr when the diagnostics command failed', () => {
    const diagnostics = collectRestartDiagnostics({
        platform: 'win32',
        run: () => ({ status: 1, stdout: '', stderr: 'Access is denied.' }),
    });

    assert.deepEqual(diagnostics, { exitCode: 1, stderr: 'Access is denied.' });
});

test('user sees stderr when the command succeeded but printed nothing on stdout', () => {
    const diagnostics = collectRestartDiagnostics({
        platform: 'win32',
        run: () => ({ status: 0, stdout: '', stderr: 'Get-NetTCPConnection is unavailable.' }),
    });

    assert.deepEqual(diagnostics, { stderr: 'Get-NetTCPConnection is unavailable.' });
});
