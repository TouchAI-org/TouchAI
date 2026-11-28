/**
 * User flows for the search window itself. The assertions read the window state from the app
 * rather than from the DOM, because the subject is the native window, not the rendering
 * inside it.
 *
 * Size/reset use the native command boundary. The isolated conversation fixture also
 * exercises the real toolbar, renderer geometry and stationary native viewport together.
 */
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import {
    assertVisible,
    callE2eBridge,
    resetSearchSurface,
    waitForE2eBridge,
    waitForTestIdDisplayed,
} from '../support/desktop.js';

async function readWindowState() {
    const result = await browser.execute(async () => {
        const bridge = window.__TOUCHAI_E2E__;
        if (!bridge || typeof bridge.getSearchWindowState !== 'function') {
            return { ok: false, error: 'getSearchWindowState is not available' };
        }

        try {
            return { ok: true, state: await bridge.getSearchWindowState() };
        } catch (error) {
            return { ok: false, error: String(error) };
        }
    });

    assertVisible(result.ok, `Reading the window state failed: ${result.error}`);
    return result.state;
}

async function resetWindow() {
    await callE2eBridge('resetSearchWindowBounds');
    await browser.waitUntil(
        async () => {
            const state = await readWindowState();
            return Math.abs(state.currentHeight - state.defaults.height) <= 2;
        },
        { timeoutMsg: 'The window did not return to its idle height.' }
    );
}

describe('user works with the search window size', () => {
    before(async () => {
        await waitForE2eBridge();
        await waitForTestIdDisplayed('search-view');
    });

    after(async () => {
        // Leave the window at its idle size so later specs start from a known state.
        await callE2eBridge('resetSearchWindowBounds');
    });

    it('user maximizes and restores a conversation repeatedly without moving its native viewport', async function () {
        await resetWindow();
        if (!(await readWindowState()).monitorHost) this.skip();
        try {
            await callE2eBridge('setConversation', [
                {
                    id: 'stable-window-regression',
                    role: 'assistant',
                    content: 'Window motion verification',
                    parts: [
                        {
                            id: 'stable-window-text',
                            type: 'text',
                            content: 'Window motion verification',
                        },
                    ],
                    timestamp: 1,
                },
            ]);
            const [control] = await $$('.toolbar-fade-overlay button[aria-pressed]');
            await control.waitForDisplayed();
            const read = () =>
                browser.execute(async () => {
                    const api = window.__TAURI__.window;
                    const host = api.getCurrentWindow();
                    const [origin, size] = await Promise.all([
                        host.outerPosition(),
                        host.outerSize(),
                    ]);
                    const card = document.querySelector('[data-testid="search-view-card"]');
                    const panel = card.getBoundingClientRect();
                    return {
                        origin: { x: origin.x, y: origin.y },
                        size: { width: size.width, height: size.height },
                        animating: card.getAnimations().length > 0,
                        panel: {
                            left: panel.left,
                            top: panel.top,
                            width: panel.width,
                            height: panel.height,
                        },
                    };
                });
            await browser.waitUntil(async () => {
                const next = await read();
                const state = await readWindowState();
                return (
                    !next.animating &&
                    next.panel.height > 60 &&
                    Math.abs(next.panel.height - state.currentHeight) < 1
                );
            });
            const initial = await read();
            const workArea = await browser.execute(async () => {
                const api = window.__TAURI__.window;
                const origin = await api.getCurrentWindow().outerPosition();
                const panel = document
                    .querySelector('[data-testid="search-view-card"]')
                    .getBoundingClientRect();
                const monitor = await api.monitorFromPoint(
                    origin.x + (panel.left + panel.width / 2) * devicePixelRatio,
                    origin.y + (panel.top + panel.height / 2) * devicePixelRatio
                );
                return {
                    width: monitor.workArea.size.width / devicePixelRatio,
                    height: monitor.workArea.size.height / devicePixelRatio,
                };
            });
            for (const maximized of [true, false, true, false, true, false]) {
                await control.click();
                const expected = maximized ? workArea : initial.panel;
                await browser.waitUntil(
                    async () => {
                        const next = await read();
                        return (
                            Math.abs(next.panel.width - expected.width) < 1 &&
                            Math.abs(next.panel.height - expected.height) < 1
                        );
                    },
                    { timeoutMsg: 'The panel did not reach its requested bounds.' }
                );
                const next = await read();
                assertVisible(
                    JSON.stringify(next.origin) === JSON.stringify(initial.origin),
                    'The native viewport moved during maximize/restore.'
                );
                assertVisible(
                    JSON.stringify(next.size) === JSON.stringify(initial.size),
                    'The native viewport resized during maximize/restore.'
                );
                if (!maximized) {
                    assertVisible(
                        Math.abs(next.panel.left - initial.panel.left) < 1 &&
                            Math.abs(next.panel.top - initial.panel.top) < 1,
                        'Restore changed the original panel position.'
                    );
                }
            }
        } finally {
            await resetSearchSurface();
        }
    });

    it('user sees the idle window at its configured width and height before any conversation opens', async () => {
        await resetWindow();

        const state = await readWindowState();
        assertVisible(
            Math.abs(state.currentHeight - state.defaults.height) <= 2,
            `The idle window was ${state.currentHeight} tall instead of ${state.defaults.height}.`
        );
        assertVisible(
            state.currentWidth === state.defaults.width,
            `The idle window was ${state.currentWidth} wide instead of ${state.defaults.width}.`
        );
    });

    it('user given a floating panel when clicking and scrolling its shadow then reaches the application below and can return to the panel', async function () {
        await resetSearchSurface();
        if (!(await readWindowState()).monitorHost) this.skip();
        await browser.execute(() =>
            window.__TAURI__.window.getCurrentWindow().setAlwaysOnTop(true)
        );
        const point = await browser.execute(() => {
            const card = document
                .querySelector('[data-testid="search-view-card"]')
                .getBoundingClientRect();
            return {
                x: card.right + 24,
                y: card.top + card.height / 2,
                insideX: card.left + card.width / 2,
                insideY: card.top + card.height / 2,
                scale: devicePixelRatio,
            };
        });
        const capabilities =
            browser.requestedCapabilities.alwaysMatch ?? browser.requestedCapabilities;
        const { stdout } = await promisify(execFile)(
            'powershell.exe',
            [
                '-NoProfile',
                '-NonInteractive',
                '-File',
                fileURLToPath(new URL('../support/windows-passthrough.ps1', import.meta.url)),
                '-Application',
                capabilities['tauri:options'].application,
                '-ClientX',
                String(point.x),
                '-ClientY',
                String(point.y),
                '-InsideX',
                String(point.insideX),
                '-InsideY',
                String(point.insideY),
                '-Scale',
                String(point.scale),
            ],
            { windowsHide: true, timeout: 45000 }
        );
        const result = JSON.parse(stdout.trim());
        assertVisible(
            result.outsideReachesReceiver && result.clicks === 1 && result.wheels === 1,
            `The transparent shadow intercepted native input: ${JSON.stringify(result)}`
        );
        assertVisible(
            result.insideReturnsToApp,
            `Returning from the shadow did not restore panel input: ${JSON.stringify(result)}`
        );
    });

    it('user given a maximized conversation when starting a new session from the toolbar or keyboard then returns to the compact search box', async () => {
        await resetSearchSurface();
        const read = () =>
            browser.execute(async () => {
                const host = window.__TAURI__.window.getCurrentWindow();
                const [origin, size, state] = await Promise.all([
                    host.outerPosition(),
                    host.outerSize(),
                    window.__TOUCHAI_E2E__.getSearchWindowState(),
                ]);
                const card = document.querySelector('[data-testid="search-view-card"]');
                const rect = card.getBoundingClientRect();
                const editor = document.querySelector(
                    '[data-testid="search-editor-host"] .ProseMirror'
                );
                return {
                    origin: { x: origin.x, y: origin.y },
                    size: { width: size.width, height: size.height },
                    panel: { width: rect.width, height: rect.height },
                    animating: card.getAnimations().length > 0,
                    conversation: Boolean(
                        document.querySelector('[data-testid="conversation-panel-host"]')
                    ),
                    editorFocused: editor?.contains(document.activeElement) ?? false,
                    state,
                };
            });
        const initial = await read();
        for (const action of ['toolbar', 'keyboard']) {
            await callE2eBridge('setConversation', [
                {
                    id: `new-session-${action}`,
                    role: 'assistant',
                    content: 'New session window regression',
                    parts: [{ id: 'text', type: 'text', content: 'New session window regression' }],
                    timestamp: 1,
                },
            ]);
            await browser.waitUntil(async () => {
                const current = await read();
                return current.conversation && !current.animating;
            });
            const [maximize] = await $$('.toolbar-fade-overlay button[aria-pressed]');
            await maximize.click();
            await browser.waitUntil(async () => {
                const current = await read();
                return (
                    (await maximize.getAttribute('aria-pressed')) === 'true' &&
                    current.panel.width > initial.panel.width + 100
                );
            });
            if (action === 'toolbar') {
                const [newSession] = await $$('.toolbar-fade-overlay button');
                await newSession.click();
            } else {
                const editor = await $('[data-testid="search-editor-host"] .ProseMirror');
                await editor.click();
                await browser.keys(['Control', 'n']);
            }
            await browser.waitUntil(
                async () => {
                    const current = await read();
                    return (
                        !current.conversation &&
                        !current.animating &&
                        current.editorFocused &&
                        Math.abs(current.panel.width - current.state.defaults.width) <= 2 &&
                        Math.abs(current.panel.height - current.state.defaults.height) <= 2
                    );
                },
                {
                    timeoutMsg: `New session via ${action} left the search box expanded or unfocused.`,
                }
            );
            if (initial.state.monitorHost) {
                const current = await read();
                assertVisible(
                    JSON.stringify(current.origin) === JSON.stringify(initial.origin) &&
                        JSON.stringify(current.size) === JSON.stringify(initial.size),
                    'Starting a new session moved or resized the fixed native viewport.'
                );
            }
        }
    });

    it('user given a Windows panel when dragging its visible edge then resizes without using the shadow', async function () {
        await resetWindow();
        const before = await readWindowState();
        if (!before.monitorHost) this.skip();

        const edge = await browser.execute(async () => {
            const card = document.querySelector('[data-testid="search-view-card"]');
            const rect = card.getBoundingClientRect();
            const runtime = await window.__TAURI_INTERNALS__.invoke('get_runtime_info');
            return {
                x: Math.floor(rect.right) - 2,
                y: Math.round(rect.top + rect.height / 2),
                scale: window.devicePixelRatio,
                isE2e: runtime.isE2eTestMode,
            };
        });
        assertVisible(edge.isE2e, 'Native pointer input requires an isolated E2E application.');
        const capabilities =
            browser.requestedCapabilities.alwaysMatch ?? browser.requestedCapabilities;
        const application = capabilities['tauri:options']?.application;
        assertVisible(typeof application === 'string', 'The E2E application path is missing.');
        const drag = (x, distance) =>
            promisify(execFile)(
                'powershell.exe',
                [
                    '-NoProfile',
                    '-NonInteractive',
                    '-File',
                    fileURLToPath(new URL('../support/windows-pointer.ps1', import.meta.url)),
                    '-Application',
                    application,
                    '-ClientX',
                    String(x),
                    '-ClientY',
                    String(edge.y),
                    '-Distance',
                    String(distance),
                    '-Scale',
                    String(edge.scale),
                ],
                // Includes PowerShell startup and compilation of the Win32 input helper.
                { windowsHide: true, timeout: 45000 }
            ).catch((error) => {
                throw new Error(
                    `Native pointer input failed (${error.code ?? error.signal}): ${error.stderr || error.stdout || error.message}`,
                    { cause: error }
                );
            });

        try {
            const outerFrameResizable = await browser.execute(() =>
                window.__TAURI_INTERNALS__.invoke('plugin:window|is_resizable', { label: 'main' })
            );
            assertVisible(!outerFrameResizable, 'The shadow host still offers native resizing.');

            // Shadow input is covered by the owned receiver above. Starting a
            // native drag there would now operate on an unrelated desktop app.
            await drag(edge.x, 32);
            await browser.waitUntil(
                async () => (await readWindowState()).currentWidth > before.currentWidth + 16,
                { timeoutMsg: 'Dragging the visible right edge did not widen the panel.' }
            );
        } finally {
            await resetWindow();
        }
    });

    it('user sees the window grow when the page asks for a taller one', async () => {
        await resetWindow();
        const before = await readWindowState();
        const target = before.defaults.height + 240;

        await callE2eBridge('resizeWindowHeight', {
            targetHeight: target,
            center: false,
            animate: false,
            respectManualOverride: false,
        });

        await browser.waitUntil(
            async () => {
                const state = await readWindowState();
                return state.currentHeight > before.currentHeight + 100;
            },
            { timeoutMsg: `The window did not grow after asking for ${target}px.` }
        );

        const after = await readWindowState();
        assertVisible(
            after.currentHeight > before.currentHeight,
            `The window height did not change: ${before.currentHeight} -> ${after.currentHeight}.`
        );
    });

    it('user gets the window back to its idle size after the page resets a grown window', async () => {
        await resetWindow();
        const initial = await readWindowState();

        // Grow it first, so the reset below is proven to undo a real change.
        await callE2eBridge('resizeWindowHeight', {
            targetHeight: initial.defaults.height + 240,
            center: false,
            animate: false,
            respectManualOverride: false,
        });
        await browser.waitUntil(
            async () => (await readWindowState()).currentHeight > initial.currentHeight + 100,
            { timeoutMsg: 'The window did not grow, so the reset below would prove nothing.' }
        );

        await callE2eBridge('resetSearchWindowBounds');

        await browser.waitUntil(
            async () => {
                const state = await readWindowState();
                return (
                    Math.abs(state.currentHeight - state.defaults.height) <= 2 &&
                    state.currentWidth === state.defaults.width
                );
            },
            { timeoutMsg: 'The window did not return to its idle size after the reset.' }
        );
    });
});
