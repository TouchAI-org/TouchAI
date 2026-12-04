// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { HOST_NAME } from './protocol.js';

/**
 * One native port per browser session. A disconnect rejects in-flight requests and does
 * not reconnect in the background: the next explicit save is a new user action.
 */
export function createNativeClient({
    connectNative,
    hostName = HOST_NAME,
    timeoutMs = 5000,
    timer = setTimeout,
    clearTimer = clearTimeout,
} = {}) {
    if (typeof connectNative !== 'function') throw new Error('connectNative is required');
    let port = null;
    let pending = new Map();

    function rejectAll(code) {
        for (const { reject, timerId } of pending.values()) {
            clearTimer(timerId);
            reject(Object.assign(new Error(code), { code }));
        }
        pending.clear();
    }

    function disconnect() {
        if (!port) return;
        const current = port;
        port = null;
        try {
            current.disconnect();
        } catch {
            // The port may already be gone.
        }
    }

    function connect() {
        if (port) return port;
        let created;
        try {
            created = connectNative(hostName);
        } catch {
            throw Object.assign(new Error('bridge-unavailable'), { code: 'bridge-unavailable' });
        }
        port = created;
        created.onMessage.addListener((message) => {
            const entry = pending.get(message?.id);
            if (!entry) return;
            pending.delete(message.id);
            clearTimer(entry.timerId);
            entry.resolve(message);
        });
        created.onDisconnect.addListener(() => {
            if (port === created) port = null;
            rejectAll('bridge-closed');
        });
        return created;
    }

    return {
        send(envelope) {
            return new Promise((resolve, reject) => {
                let connected;
                try {
                    connected = connect();
                } catch (error) {
                    reject(error);
                    return;
                }
                const timerId = timer(() => {
                    if (!pending.delete(envelope.id)) return;
                    reject(Object.assign(new Error('bridge-timeout'), { code: 'bridge-timeout' }));
                }, timeoutMs);
                pending.set(envelope.id, { resolve, reject, timerId });
                try {
                    connected.postMessage(envelope);
                } catch {
                    pending.delete(envelope.id);
                    clearTimer(timerId);
                    reject(Object.assign(new Error('bridge-closed'), { code: 'bridge-closed' }));
                }
            });
        },
        disconnect,
    };
}
