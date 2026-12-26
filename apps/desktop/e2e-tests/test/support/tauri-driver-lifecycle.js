const DEFAULT_TAURI_DRIVER_SHUTDOWN_TIMEOUT_MS = 15000;

function hasExited(childProcess) {
    return (
        (childProcess?.exitCode !== null && childProcess?.exitCode !== undefined) ||
        (childProcess?.signalCode !== null && childProcess?.signalCode !== undefined)
    );
}

/**
 * Wait until a child process has emitted its terminal lifecycle event. The
 * runner must not reuse a fixed WebDriver port while the previous driver is
 * still alive, even when `kill()` has already returned.
 */
export function waitForChildProcessExit(
    childProcess,
    timeoutMs = DEFAULT_TAURI_DRIVER_SHUTDOWN_TIMEOUT_MS
) {
    if (!childProcess || hasExited(childProcess)) {
        return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
        let settled = false;
        const finish = (error) => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            childProcess.removeListener('exit', onExit);
            childProcess.removeListener('close', onExit);
            childProcess.removeListener('error', onError);
            if (error) {
                reject(error);
            } else {
                resolve();
            }
        };
        const onExit = () => finish();
        const onError = (error) =>
            finish(new Error(`tauri-driver failed while shutting down: ${error.message}`));
        const timeout = setTimeout(() => {
            finish(
                new Error(
                    `tauri-driver did not exit within ${timeoutMs}ms after the E2E session ended.`
                )
            );
        }, timeoutMs);

        childProcess.once('exit', onExit);
        childProcess.once('close', onExit);
        childProcess.once('error', onError);

        // The process may have exited between the initial check and listener
        // registration. Resolve in that case instead of waiting for a missed event.
        if (hasExited(childProcess)) onExit();
    });
}

export async function terminateChildProcess(
    childProcess,
    timeoutMs = DEFAULT_TAURI_DRIVER_SHUTDOWN_TIMEOUT_MS
) {
    if (!childProcess || hasExited(childProcess)) return;

    try {
        childProcess.kill();
    } catch (error) {
        if (!hasExited(childProcess)) throw error;
    }

    await waitForChildProcessExit(childProcess, timeoutMs);
}
