import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createNativeClient } from '../src/native.js';

function fakePort() {
    const messageListeners = [];
    const disconnectListeners = [];
    return {
        sent: [],
        disconnects: 0,
        onMessage: { addListener: (listener) => messageListeners.push(listener) },
        onDisconnect: { addListener: (listener) => disconnectListeners.push(listener) },
        postMessage(message) {
            this.sent.push(message);
        },
        // Our disconnect must not echo onDisconnect, so a browser close stays a separate path.
        disconnect() {
            this.disconnects += 1;
        },
        respond(message) {
            for (const listener of messageListeners) listener(message);
        },
        close() {
            for (const listener of disconnectListeners) listener();
        },
    };
}

function fakeClock() {
    const scheduled = new Map();
    let id = 0;
    return {
        timer(callback) {
            id += 1;
            scheduled.set(id, callback);
            return id;
        },
        clearTimer(timerId) {
            scheduled.delete(timerId);
        },
        fireAll() {
            const due = [...scheduled.values()];
            scheduled.clear();
            for (const callback of due) callback();
        },
        outstanding() {
            return scheduled.size;
        },
    };
}

function envelope(id) {
    return { v: 1, id, method: 'capture', payload: {} };
}

function clientOver(ports, extra = {}) {
    let index = 0;
    return {
        connectCount: () => index,
        client: createNativeClient({ connectNative: () => ports[index++], ...extra }),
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

    it('user saves twice through one port before anything fails', async () => {
        const port = fakePort();
        let connects = 0;
        const client = createNativeClient({
            connectNative: () => {
                connects += 1;
                return port;
            },
        });

        const first = client.send(envelope('a'));
        port.respond({ v: 1, id: 'a', ok: true, itemId: 'kb-1' });
        await first;
        const second = client.send(envelope('b'));
        port.respond({ v: 1, id: 'b', ok: true, itemId: 'kb-2' });
        await second;

        assert.equal(connects, 1, 'a healthy session is reused for the next save');
        assert.equal(port.sent.length, 2);
        assert.equal(port.disconnects, 0);
    });
});

describe('user sees why the host could not start the bridge', () => {
    it('user keeps the startup reason for every in-flight save', async () => {
        for (const code of [
            'bridge-config-missing',
            'bridge-config-invalid',
            'pairing-rejected',
            'bridge-timeout',
        ]) {
            const port = fakePort();
            const { client, connectCount } = clientOver([port, port]);

            const first = client.send(envelope('a'));
            const second = client.send(envelope('b'));
            port.respond({ v: 1, id: '', ok: false, error: code });

            await assert.rejects(first, (error) => error.code === code, code);
            await assert.rejects(second, (error) => error.code === code, code);
            assert.equal(port.disconnects, 1, `${code} must close the port that failed`);
            assert.equal(connectCount(), 1, `${code} must not reconnect by itself`);

            const next = client.send(envelope('c'));
            assert.equal(connectCount(), 2, `${code} leaves a fresh start for the next save`);
            port.respond({ v: 1, id: 'c', ok: true, itemId: 'kb-3' });
            await assert.doesNotReject(next);
        }
    });

    it('user gets no false success from an id-less or wrongly versioned reply', async () => {
        for (const message of [
            { v: 1, id: '', ok: true, itemId: 'kb-1' },
            { v: 2, id: '', ok: false, error: 'bridge-config-missing' },
            { v: 1, id: '', ok: false, error: '' },
            { v: 1, id: '', ok: false },
            { v: 1, ok: false, error: 'bridge-config-missing' },
        ]) {
            const port = fakePort();
            const { client } = clientOver([port]);

            const pending = client.send(envelope('a'));
            port.respond(message);
            port.close();

            await assert.rejects(
                pending,
                (error) => error.code === 'bridge-closed',
                JSON.stringify(message)
            );
        }
    });
});

describe('user gets one ended session instead of a reused bridge', () => {
    it('user has each in-flight save refused on timeout', { timeout: 1000 }, async () => {
        const port = fakePort();
        const clock = fakeClock();
        const { client, connectCount } = clientOver([port, port], {
            timer: clock.timer,
            clearTimer: clock.clearTimer,
        });

        const first = client.send(envelope('a'));
        const second = client.send(envelope('b'));
        clock.fireAll();

        await assert.rejects(first, (error) => error.code === 'bridge-timeout');
        await assert.rejects(second, (error) => error.code === 'bridge-timeout');
        assert.equal(port.disconnects, 1, 'a timed out session must not stay open');
        assert.equal(clock.outstanding(), 0, 'the ended session leaves no timers behind');

        const next = client.send(envelope('c'));
        assert.equal(connectCount(), 2, 'the next explicit save starts a new connection');
        port.respond({ v: 1, id: 'c', ok: true, itemId: 'kb-3' });
        await assert.doesNotReject(next);
    });

    it('user keeps a new session when the old port reports late', { timeout: 1000 }, async () => {
        const ports = [fakePort(), fakePort()];
        const clock = fakeClock();
        const { client, connectCount } = clientOver(ports, {
            timer: clock.timer,
            clearTimer: clock.clearTimer,
        });

        const first = client.send(envelope('a'));
        clock.fireAll();
        await assert.rejects(first, (error) => error.code === 'bridge-timeout');

        const second = client.send(envelope('b'));
        assert.equal(connectCount(), 2);
        ports[0].respond({ v: 1, id: 'b', ok: true, itemId: 'from-a-stale-port' });
        ports[0].respond({ v: 1, id: '', ok: false, error: 'bridge-config-missing' });
        ports[0].close();
        ports[1].respond({ v: 1, id: 'b', ok: true, itemId: 'kb-2' });

        assert.equal((await second).itemId, 'kb-2');
        assert.equal(ports[1].disconnects, 0);
    });

    it('user gets a closed bridge from an explicit disconnect', { timeout: 1000 }, async () => {
        const ports = [fakePort(), fakePort()];
        const { client, connectCount } = clientOver(ports);

        const first = client.send(envelope('a'));
        client.disconnect();
        await assert.rejects(first, (error) => error.code === 'bridge-closed');
        assert.equal(ports[0].disconnects, 1);

        const second = client.send(envelope('b'));
        assert.equal(connectCount(), 2);
        ports[1].respond({ v: 1, id: 'b', ok: true, itemId: 'kb-2' });
        await assert.doesNotReject(second);
    });

    it('user does not reuse a port that refused the write', { timeout: 1000 }, async () => {
        const ports = [fakePort(), fakePort()];
        const clock = fakeClock();
        const { client, connectCount } = clientOver(ports, {
            timer: clock.timer,
            clearTimer: clock.clearTimer,
        });

        const first = client.send(envelope('a'));
        assert.equal(ports[0].sent.length, 1);
        ports[0].postMessage = () => {
            throw new Error('pipe gone');
        };
        const second = client.send(envelope('b'));

        await assert.rejects(second, (error) => error.code === 'bridge-closed');
        await assert.rejects(first, (error) => error.code === 'bridge-closed');
        assert.equal(ports[0].disconnects, 1, 'a refused write ends the session');
        assert.equal(clock.outstanding(), 0);

        const third = client.send(envelope('c'));
        assert.equal(connectCount(), 2, 'the next save must not reuse the refused port');
        ports[1].respond({ v: 1, id: 'c', ok: true, itemId: 'kb-3' });
        await assert.doesNotReject(third);
    });
});
