import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';

import { allocateE2eDriverPorts, waitForE2eDriver } from './wdio.driver.js';

async function listen(testContext, port = 0, ready = true) {
    const server = createServer((request, response) => {
        if (request.url !== '/status') {
            response.writeHead(404).end();
            return;
        }
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ value: { ready } }));
    });
    testContext.after(async () => {
        if (server.listening) await new Promise((resolve) => server.close(resolve));
    });
    const listening = once(server, 'listening');
    server.listen(port, '127.0.0.1');
    await listening;
    return server.address().port;
}

test('user given a retiring E2E worker when the next starts then both of its driver endpoints can listen', async (t) => {
    const previous = await allocateE2eDriverPorts();
    await listen(t, previous.port);
    await listen(t, previous.nativePort);

    const next = await allocateE2eDriverPorts();
    await listen(t, next.port);
    await listen(t, next.nativePort);
});

test('user given a listening proxy without a ready native driver when starting then receives a startup error', async (t) => {
    const port = await listen(t, 0, false);

    await assert.rejects(waitForE2eDriver(port, 250), /did not report ready/);
});

test('user given a ready native driver behind its proxy when starting then can continue', async (t) => {
    const port = await listen(t);

    await waitForE2eDriver(port);
});
