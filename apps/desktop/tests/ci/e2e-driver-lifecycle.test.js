import { EventEmitter } from 'node:events';

import { describe, expect, it } from 'vitest';

import {
    terminateChildProcess,
    waitForChildProcessExit,
} from '../../e2e-tests/test/support/tauri-driver-lifecycle.js';

class FakeChildProcess extends EventEmitter {
    exitCode = null;
    signalCode = null;
    killCalls = 0;

    kill() {
        this.killCalls += 1;
        return true;
    }

    exit() {
        this.exitCode = 0;
        this.emit('exit', 0, null);
    }
}

describe('user manages the tauri-driver lifecycle between desktop E2E sessions', () => {
    it('user given a running driver when the session closes then waits for its exit before resolving', async () => {
        const child = new FakeChildProcess();
        let settled = false;
        const waiting = waitForChildProcessExit(child, 1000).then(() => {
            settled = true;
        });

        await Promise.resolve();
        expect(settled).toBe(false);

        child.exit();
        await waiting;

        expect(settled).toBe(true);
    });

    it('user given a running driver when terminating a session then kills it and waits for the terminal event', async () => {
        const child = new FakeChildProcess();
        const termination = terminateChildProcess(child, 1000);

        expect(child.killCalls).toBe(1);
        child.exit();
        await expect(termination).resolves.toBeUndefined();
    });

    it('user given an already exited driver when terminating a session then does not send another kill signal', async () => {
        const child = new FakeChildProcess();
        child.exit();

        await expect(terminateChildProcess(child, 1000)).resolves.toBeUndefined();

        expect(child.killCalls).toBe(0);
    });
});
