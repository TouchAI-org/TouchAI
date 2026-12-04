import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createNativeClient } from '../src/native.js';

function fakePort() {
    const messageListeners = [];
    const disconnectListeners = [];
    return {
        sent: [],
        onMessage: { addListener: (listener) => messageListeners.push(listener) },
        onDisconnect: { addListener: (listener) => disconnectListeners.push(listener) },
        postMessage(message) {
            this.sent.push(message);
        },
        disconnect() {},
        respond(message) {
            for (const listener of messageListeners) listener(message);
        },
        close() {
            for (const listener of disconnectListeners) listener();
        },
    };
}

describe('user saves through the native messaging port', () => {
    it('user gets the response that matches this request id', async () => {
        const port = fakePort();
        const client = createNativeClient({ connectNative: () => port });

        const pending = client.send({ v: 1, id: 'a', method: 'capture', payload: {} });
        port.respond({ v: 1, id: 'other', ok: false });
        port.respond({ v: 1, id: 'a', ok: true, itemId: 'kb-1' });

        await assert.doesNotReject(pending);
        assert.equal((await pending).itemId, 'kb-1');
        assert.equal(port.sent.length, 1);
    });

    it('user sees an unconfirmed save when the bridge closes before responding', async () => {
        const port = fakePort();
        const client = createNativeClient({ connectNative: () => port });

        const pending = client.send({ v: 1, id: 'a', method: 'capture', payload: {} });
        port.close();

        await assert.rejects(pending, (error) => error.code === 'bridge-closed');
    });

    it('user sees a timeout instead of a false success', async () => {
        const port = fakePort();
        const client = createNativeClient({
            connectNative: () => port,
            timeoutMs: 5,
        });

        await assert.rejects(
            client.send({ v: 1, id: 'a', method: 'capture', payload: {} }),
            (error) => error.code === 'bridge-timeout'
        );
    });

    it('user is told the bridge is unavailable when the browser cannot start it', async () => {
        const client = createNativeClient({
            connectNative: () => {
                throw new Error('not found');
            },
        });

        await assert.rejects(
            client.send({ v: 1, id: 'a', method: 'capture', payload: {} }),
            (error) => error.code === 'bridge-unavailable'
        );
    });

    it('user does not get an automatic reconnect after a disconnect', async () => {
        const ports = [fakePort(), fakePort()];
        let index = 0;
        const client = createNativeClient({
            connectNative: () => ports[index++],
        });

        const first = client.send({ v: 1, id: 'a', method: 'capture', payload: {} });
        ports[0].close();
        await assert.rejects(first, (error) => error.code === 'bridge-closed');
        assert.equal(index, 1);

        const second = client.send({ v: 1, id: 'b', method: 'capture', payload: {} });
        assert.equal(index, 2);
        ports[1].respond({ v: 1, id: 'b', ok: true });
        await assert.doesNotReject(second);
    });
});
