import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

import { provisionFontForAppRoot } from './e2e-font.js';
import SpecTimingsReporter from './reporters/spec-timings.js';
import { readShardPlan, selectShard } from './shard.js';
import { createAgentFixture, seedIsolatedDatabase } from './test/support/agent-fixture.js';
import { useIsolatedGlobalShortcut, waitForE2eBridge } from './test/support/desktop.js';
import { SKILL_FIXTURE_CONTENT, SKILL_FIXTURE_NAME } from './test/support/fixtures.js';
import { terminateChildProcess } from './test/support/tauri-driver-lifecycle.js';
import { startRelaunchableApp, waitForRelaunchDebugger } from './test/support/windows-relaunch.js';
import { allocateE2eDriverPorts, E2E_DRIVER_HOST, waitForE2eDriver } from './wdio.driver.js';
import {
    resolveE2eAppBinaryPath,
    resolveE2eRuntimeDirectory,
    resolveTauriBuildArgs,
} from './wdio.paths.js';
import { withE2eWebView2Env } from './webview2-env.js';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const desktopRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(desktopRoot, '..', '..');
const runtimeRoot = resolveE2eRuntimeDirectory(repoRoot);
const visualBaselineRoot = path.resolve(__dirname, '__snapshots__');
const visualRuntimeRoot = path.resolve(runtimeRoot, 'visual');
const updateVisualBaselines = process.env.UPDATE_VISUAL_BASELINE === '1';

/**
 * Which specifications this run owns. CI passes `TOUCHAI_E2E_SHARD=n/m`; without it the
 * whole plan runs, still as one shared session plus one session per isolated spec, which
 * is what a local `pnpm test:e2e` has always done.
 */
const selectedSpecs = (() => {
    const selection = selectShard(readShardPlan(), process.env.TOUCHAI_E2E_SHARD);
    const specPath = (name) => path.join(__dirname, 'test/specs', name);
    const groups = [];

    if (selection.shared.length > 0) {
        groups.push(selection.shared.map(specPath));
    }

    for (const name of selection.isolated) {
        groups.push(specPath(name));
    }

    return groups;
})();

let tauriDriver;
let tauriDriverClosePromise;
let exitRequested = false;
let sessionRuntimePath;
let agentFixture;
let sessionPrepared = false;
let relaunchJob;

function resolveCargoTargetDirectory() {
    if (process.env.TOUCHAI_CARGO_TARGET_DIR) {
        return path.isAbsolute(process.env.TOUCHAI_CARGO_TARGET_DIR)
            ? process.env.TOUCHAI_CARGO_TARGET_DIR
            : path.resolve(repoRoot, process.env.TOUCHAI_CARGO_TARGET_DIR);
    }

    const temporaryTargetDirectory = path.resolve(resolveTempDirectory(), 'touchai-cargo-target');
    try {
        fs.mkdirSync(temporaryTargetDirectory, { recursive: true });
        return temporaryTargetDirectory;
    } catch {
        return path.resolve(desktopRoot, 'src-tauri', 'target');
    }
}

function resolveAppBinaryPath() {
    return resolveE2eAppBinaryPath(resolveCargoTargetDirectory());
}

function assertBuiltAppExists() {
    const appBinaryPath = resolveAppBinaryPath();

    if (!fs.existsSync(appBinaryPath)) {
        throw new Error(
            `TouchAI E2E binary was not produced at ${appBinaryPath}. Check the Tauri build output above.`
        );
    }

    return appBinaryPath;
}

function assertE2ePreflight() {
    const result = spawnSync(
        process.execPath,
        ['--test', 'startup-failure.test.js', 'wdio.driver.test.js', 'desktop.diagnostics.test.js'],
        {
            cwd: __dirname,
            stdio: 'inherit',
            env: {
                ...process.env,
                TOUCHAI_STARTUP_TEST_BINARY: assertBuiltAppExists(),
                TEMP: resolveTempDirectory(),
                TMP: resolveTempDirectory(),
            },
        }
    );
    if (result.error || result.status !== 0) {
        // WDIO can swallow onPrepare errors and still exit successfully. Terminate
        // the runner directly so this preflight failure always blocks the E2E gate.
        console.error('Desktop E2E preflight failed. Check the output above.');
        process.exit(typeof result.status === 'number' ? result.status || 1 : 1);
    }
}

function resolveTempDirectory() {
    if (process.env.TOUCHAI_TEST_TEMP) {
        return process.env.TOUCHAI_TEST_TEMP;
    }

    const legacyWorkspaceTemp = 'G:\\codex-temp';
    if (fs.existsSync(legacyWorkspaceTemp)) {
        return legacyWorkspaceTemp;
    }

    const workspaceTemp = path.resolve(runtimeRoot, 'tmp');
    try {
        fs.mkdirSync(workspaceTemp, { recursive: true });
        return workspaceTemp;
    } catch {
        // Fall through to system temp directories.
    }

    return process.env.TEMP ?? process.env.TMP;
}

function resolveTauriDriverPath() {
    const binaryName = process.platform === 'win32' ? 'tauri-driver.exe' : 'tauri-driver';
    const cargoBinary = path.resolve(os.homedir(), '.cargo', 'bin', binaryName);

    if (fs.existsSync(cargoBinary)) {
        return cargoBinary;
    }

    throw new Error(
        'tauri-driver is not installed. Run `cargo install tauri-driver --locked` first.'
    );
}

function resolveNativeDriverPath() {
    if (process.env.TOUCHAI_MSEDGEDRIVER_PATH) {
        return process.env.TOUCHAI_MSEDGEDRIVER_PATH;
    }

    if (process.platform !== 'win32') {
        return undefined;
    }

    const workspaceDriver = path.resolve(repoRoot, '.e2e-tools', 'msedgedriver.exe');
    if (fs.existsSync(workspaceDriver)) {
        return workspaceDriver;
    }

    const pathLookup = spawnSync('where', ['msedgedriver'], {
        encoding: 'utf8',
        shell: true,
    });

    if (pathLookup.status === 0) {
        const resolvedPath = pathLookup.stdout
            .split(/\r?\n/)
            .map((line) => line.trim())
            .find(Boolean);

        if (resolvedPath) {
            return resolvedPath;
        }
    }

    throw new Error(
        'msedgedriver.exe was not found. Install a matching Edge driver via the official Tauri WebDriver docs or set TOUCHAI_MSEDGEDRIVER_PATH.'
    );
}

function closeTauriDriver() {
    exitRequested = true;
    const driver = tauriDriver;
    if (!driver) return Promise.resolve();
    if (tauriDriverClosePromise) return tauriDriverClosePromise;

    tauriDriverClosePromise = terminateChildProcess(driver).finally(() => {
        if (tauriDriver === driver) tauriDriver = undefined;
    });
    return tauriDriverClosePromise;
}

function registerShutdownCleanup(handler) {
    const cleanup = () => {
        try {
            handler();
        } finally {
            process.exit();
        }
    };

    process.on('exit', cleanup);
    process.on('SIGINT', cleanup);
    process.on('SIGTERM', cleanup);
    process.on('SIGHUP', cleanup);
    process.on('SIGBREAK', cleanup);
}

registerShutdownCleanup(() => {
    relaunchJob?.kill();
    void closeTauriDriver().catch((error) => {
        console.error('tauri-driver shutdown failed:', error);
    });
});

export const config = {
    hostname: E2E_DRIVER_HOST,
    specs: selectedSpecs,
    // Stopping at the first failure hid the rest of the suite behind one failing spec, so
    // a reviewer learned one defect per push. The shards make the extra report cheap.
    bail: 0,
    maxInstances: 1,
    waitforTimeout: 15000,
    connectionRetryTimeout: 120000,
    services: [
        [
            'visual',
            {
                baselineFolder: visualBaselineRoot,
                screenshotPath: visualRuntimeRoot,
                autoSaveBaseline: updateVisualBaselines,
                clearRuntimeFolder: true,
                disableCSSAnimation: true,
                disableBlinkingCursor: true,
                hideScrollBars: true,
                waitForFontsLoaded: true,
                alwaysSaveActualImage: false,
                // The CSS layout is pinned by the window sizes the specs set, so the
                // only difference left between machines is the render scale: the
                // app renders at the OS DPI (150% on a laptop, 100% on a CI runner),
                // and WebView2 ignores --force-device-scale-factor. Resizing the
                // actual image to the baseline dimensions removes that difference
                // without touching layout, because both are the same CSS size.
                // Antialiasing is forgiven for the same reason: rescaling re-renders
                // glyph edges, and a font or colour change still moves far more pixels.
                compareOptions: {
                    scaleImagesToSameSize: true,
                    ignoreAntialiasing: true,
                },
                formatImageName: '{tag}',
                savePerInstance: false,
            },
        ],
    ],
    capabilities: [
        {
            maxInstances: 1,
            'tauri:options': {
                application: resolveAppBinaryPath(),
            },
        },
    ],
    // The timings reporter only writes when the workflow gives it a file to write, and
    // the shard plan is rebalanced from exactly that file.
    reporters: [
        'spec',
        [SpecTimingsReporter, { outputFile: process.env.TOUCHAI_E2E_TIMINGS_FILE }],
    ],
    framework: 'mocha',
    mochaOpts: {
        ui: 'bdd',
        timeout: 120000,
    },
    onPrepare: () => {
        // Local visual-regression iteration can reuse the binary from the previous
        // run. CI performs a preceding fresh explicit build, so the skip flag is only
        // used for that checkout's execution path to reuse the binary it just built.
        // The default Cargo target lives under `runtimeRoot/tmp`, so clearing the
        // whole directory would delete the binary this branch is meant to reuse.
        if (process.env.TOUCHAI_E2E_SKIP_BUILD === '1') {
            if (fs.existsSync(runtimeRoot)) {
                for (const entry of fs.readdirSync(runtimeRoot)) {
                    if (entry === 'tmp') {
                        continue;
                    }
                    fs.rmSync(path.resolve(runtimeRoot, entry), {
                        recursive: true,
                        force: true,
                    });
                }
            }
            fs.mkdirSync(runtimeRoot, { recursive: true });
            assertBuiltAppExists();
            assertE2ePreflight();
            return;
        }

        fs.rmSync(runtimeRoot, { recursive: true, force: true });
        fs.mkdirSync(runtimeRoot, { recursive: true });

        const buildResult = spawnSync('pnpm', resolveTauriBuildArgs(), {
            cwd: repoRoot,
            stdio: 'inherit',
            shell: true,
            env: withE2eWebView2Env({
                ...process.env,
                CARGO_TARGET_DIR: resolveCargoTargetDirectory(),
                TEMP: resolveTempDirectory(),
                TMP: resolveTempDirectory(),
            }),
        });

        if (buildResult.status !== 0) {
            console.error(
                `Failed to build TouchAI debug binary for E2E. Exit code: ${buildResult.status}`
            );
            process.exit(buildResult.status ?? 1);
        }

        assertBuiltAppExists();
        assertE2ePreflight();
    },
    beforeSession: async (workerConfig, capabilities, specs) => {
        const cargoTargetDirectory = resolveCargoTargetDirectory();
        const tempDirectory = resolveTempDirectory();
        const binary = assertBuiltAppExists();
        process.env.TOUCHAI_CARGO_TARGET_DIR = cargoTargetDirectory;
        process.env.TOUCHAI_TEST_TEMP = tempDirectory;
        fs.mkdirSync(tempDirectory, { recursive: true });
        exitRequested = false;
        tauriDriverClosePromise = undefined;
        sessionPrepared = false;

        const tauriDriverPath = resolveTauriDriverPath();
        const nativeDriverPath = resolveNativeDriverPath();

        sessionRuntimePath = path.resolve(runtimeRoot, `session-${Date.now()}`);
        fs.mkdirSync(sessionRuntimePath, { recursive: true });
        const usesAgentFixture = specs.some((spec) =>
            /(?:agent-core|agent-tools|model-setup|data-management(?:-integrity|-interactions)?)\.e2e\.js$/u.test(
                spec
            )
        );
        if (usesAgentFixture) {
            agentFixture = await createAgentFixture(sessionRuntimePath);
        } else {
            seedIsolatedDatabase(path.join(sessionRuntimePath, 'data', 'touchai.db'));
        }

        const userHome = path.join(sessionRuntimePath, 'user-home');
        const appData = path.join(userHome, 'AppData', 'Roaming');
        const localAppData = path.join(userHome, 'AppData', 'Local');
        if (process.platform === 'win32') {
            // Windows rejects known-folder lookups when the isolated profile lacks these folders.
            fs.mkdirSync(appData, { recursive: true });
            fs.mkdirSync(localAppData, { recursive: true });
            for (const folder of ['Desktop', 'Documents', 'Downloads']) {
                fs.mkdirSync(path.join(userHome, folder), { recursive: true });
            }
        }
        const skillDirectory = path.join(userHome, '.agents', 'skills', SKILL_FIXTURE_NAME);
        fs.mkdirSync(skillDirectory, { recursive: true });
        fs.writeFileSync(path.join(skillDirectory, 'SKILL.md'), SKILL_FIXTURE_CONTENT);

        // Without the product font the app falls back to a generic serif and every
        // screenshot stops matching what a user sees. Provisioning is verified
        // against the product's own sha256, so a bad download fails the run rather
        // than quietly changing the baselines.
        await provisionFontForAppRoot({
            appRoot: sessionRuntimePath,
            cacheDirectory: path.resolve(cargoTargetDirectory, 'e2e-font-cache'),
        });

        const webviewUserDataFolder = path.resolve(sessionRuntimePath, 'webview2-user-data');
        fs.mkdirSync(webviewUserDataFolder, { recursive: true });
        const { port, nativePort } = await allocateE2eDriverPorts();
        workerConfig.port = port;
        const driverArgs = [
            '--port',
            String(port),
            '--native-port',
            String(nativePort),
            ...(nativeDriverPath ? ['--native-driver', nativeDriverPath] : []),
        ];

        // TouchAI.exe must be the application process msedgedriver attaches to.
        // Pass E2E env through tauri-driver so the app inherits TOUCHAI_E2E and
        // applies additionalBrowserArgs in Rust (wry ignores WEBVIEW2_* env alone).
        const sessionEnv = withE2eWebView2Env(
            {
                ...process.env,
                CARGO_TARGET_DIR: cargoTargetDirectory,
                TEMP: tempDirectory,
                TOUCHAI_APP_ROOT: sessionRuntimePath,
                TOUCHAI_E2E: '1',
                USERPROFILE: userHome,
                HOME: userHome,
                ...(process.platform === 'win32'
                    ? { APPDATA: appData, LOCALAPPDATA: localAppData }
                    : {}),
                TMP: tempDirectory,
            },
            { userDataFolder: webviewUserDataFolder }
        );
        if (
            process.platform === 'win32' &&
            specs.some((spec) => /miniapp-restore\.e2e\.js$/u.test(spec))
        ) {
            relaunchJob = await startRelaunchableApp(binary, sessionRuntimePath, sessionEnv);
            const { debuggerAddress } = await waitForRelaunchDebugger(
                sessionRuntimePath,
                undefined,
                relaunchJob
            );
            delete capabilities['tauri:options'];
            Object.assign(capabilities, {
                browserName: 'webview2',
                'wdio:enforceWebDriverClassic': true,
                'ms:edgeOptions': { debuggerAddress },
            });
        }

        tauriDriver = spawn(tauriDriverPath, driverArgs, {
            stdio: [null, process.stdout, process.stderr],
            env: sessionEnv,
        });

        tauriDriver.on('error', (error) => {
            if (exitRequested) return;
            console.error('tauri-driver error:', error);
            process.exit(1);
        });

        tauriDriver.on('exit', (code) => {
            if (!exitRequested) {
                console.error('tauri-driver exited with code:', code);
                process.exit(1);
            }
        });

        try {
            await waitForE2eDriver(port);
        } catch (error) {
            console.error(`Could not start tauri-driver with native port ${nativePort}:`, error);
            process.exit(1);
        }
    },
    beforeSuite: async () => {
        if (sessionPrepared) return;
        // Service `before` hooks run concurrently. Finish visual-service startup
        // before switching native WebViews or sending fixture commands.
        await waitForE2eBridge();
        await useIsolatedGlobalShortcut(sessionRuntimePath);
        sessionPrepared = true;
    },
    afterSession: async () => {
        try {
            await closeTauriDriver();
        } finally {
            if (relaunchJob) {
                const job = relaunchJob;
                relaunchJob = undefined;
                await terminateChildProcess(job);
            }
            await agentFixture?.close();
            agentFixture = undefined;
        }
    },
};
