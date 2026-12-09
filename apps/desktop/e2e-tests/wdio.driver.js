import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

export const E2E_DRIVER_HOST = '127.0.0.1';

export async function allocateE2eDriverPorts() {
    const reservations = [];
    try {
        // Hold both sockets until we have two distinct OS-assigned ports to pass to tauri-driver.
        for (let index = 0; index < 2; index++) {
            const server = createServer();
            const listening = once(server, 'listening');
            server.listen(0, E2E_DRIVER_HOST);
            await listening;
            reservations.push(server);
        }
        const [port, nativePort] = reservations.map((server) => server.address().port);
        return { port, nativePort };
    } finally {
        await Promise.all(
            reservations.map((server) => new Promise((resolve) => server.close(resolve)))
        );
    }
}

export async function waitForE2eDriver(port, timeoutMs = 15000) {
    const endpoint = `http://${E2E_DRIVER_HOST}:${port}/status`;
    const deadline = Date.now() + timeoutMs;
    let lastError;
    while (Date.now() < deadline) {
        try {
            // The intermediary can listen even if msedgedriver failed to claim its socket.
            const response = await fetch(endpoint, {
                redirect: 'error',
                signal: AbortSignal.timeout(Math.max(1, Math.min(1000, deadline - Date.now()))),
            });
            if (response.ok && (await response.json()).value?.ready === true) return;
        } catch (error) {
            lastError = error;
        }
        await delay(Math.max(0, Math.min(250, deadline - Date.now())));
    }
    throw new Error(`WebDriver at ${endpoint} did not report ready within ${timeoutMs}ms.`, {
        cause: lastError,
    });
}
