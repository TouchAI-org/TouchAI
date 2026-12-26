import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import {
    compileWindowsExecutable,
    DEFAULT_E2E_WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS,
} from '../../webview2-env.js';

export async function startRelaunchableApp(binary, appRoot, env) {
    const launcher = compileWindowsExecutable(
        fileURLToPath(new URL('../../fixtures/windows-job-launcher.cs', import.meta.url)),
        path.join(appRoot, 'windows-job-launcher.exe')
    );
    // EdgeDriver normally owns the application and can terminate its replacement.
    const child = spawn(launcher, ['--keep-job-open', binary], {
        stdio: ['pipe', process.stdout, process.stderr],
        windowsHide: true,
        env: {
            ...env,
            WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
                DEFAULT_E2E_WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS.replace(
                    '--remote-debugging-port=9222',
                    '--remote-debugging-port=0'
                ),
        },
    });
    await new Promise((resolve, reject) => child.once('spawn', resolve).once('error', reject));
    return child;
}

export async function waitForRelaunchDebugger(appRoot, previousBrowser, job) {
    const activePortPath = path.join(
        appRoot,
        'webview2-user-data',
        'EBWebView',
        'DevToolsActivePort'
    );
    const deadline = Date.now() + 30000;
    let lastError;
    while (Date.now() < deadline) {
        if (job && (job.exitCode !== null || job.signalCode !== null)) {
            throw new Error(
                `The native application job exited before attachment (${job.exitCode}).`
            );
        }
        try {
            const [port, browserId] = (await fs.readFile(activePortPath, 'utf8'))
                .trim()
                .split(/\r?\n/u);
            if (
                /^\d+$/u.test(port) &&
                Number(port) > 0 &&
                Number(port) <= 65535 &&
                browserId?.startsWith('/devtools/browser/') &&
                browserId !== previousBrowser
            ) {
                const debuggerAddress = `127.0.0.1:${port}`;
                const response = await fetch(`http://${debuggerAddress}/json/version`, {
                    signal: AbortSignal.timeout(1000),
                });
                const version = await response.json();
                if (new URL(version.webSocketDebuggerUrl).pathname === browserId) {
                    return { debuggerAddress, browserId };
                }
            }
        } catch (error) {
            lastError = error;
        }
        await delay(250);
    }
    throw new Error(
        `The ${previousBrowser ? 'replacement' : 'initial'} WebView debugger did not become ready.`,
        {
            cause: lastError,
        }
    );
}
