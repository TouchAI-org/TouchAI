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
    let session = null;

    // The host reports a start it could not complete with no request id to match.
    function isStartupFailure(message) {
        return (
            message?.v === 1 &&
            message.id === '' &&
            message.ok === false &&
            typeof message.error === 'string' &&
            message.error !== ''
        );
    }

    function endSession(closing, code) {
        if (session === closing) session = null;
        for (const { reject, timerId } of closing.pending.values()) {
            clearTimer(timerId);
            reject(Object.assign(new Error(code), { code }));
        }
        closing.pending.clear();
        try {
            closing.port.disconnect();
        } catch {
            // The port may already be gone.
        }
    }

    function connect() {
        if (session) return session;
        let port;
        try {
            port = connectNative(hostName);
        } catch {
            throw Object.assign(new Error('bridge-unavailable'), { code: 'bridge-unavailable' });
        }
        const created = { port, pending: new Map() };
        port.onMessage.addListener((message) => {
            if (session !== created) return;
            if (isStartupFailure(message)) {
                endSession(created, message.error);
                return;
            }
            const entry = created.pending.get(message?.id);
            if (!entry) return;
            created.pending.delete(message.id);
            clearTimer(entry.timerId);
            entry.resolve(message);
        });
        port.onDisconnect.addListener(() => {
            if (session === created) endSession(created, 'bridge-closed');
        });
        session = created;
        return created;
    }

    return {
        send(envelope) {
            return new Promise((resolve, reject) => {
                let active;
                try {
                    active = connect();
                } catch (error) {
                    reject(error);
                    return;
                }
                const timerId = timer(() => {
                    if (session === active && active.pending.has(envelope.id)) {
                        endSession(active, 'bridge-timeout');
                    }
                }, timeoutMs);
                active.pending.set(envelope.id, { resolve, reject, timerId });
                try {
                    active.port.postMessage(envelope);
                } catch {
                    if (session === active) endSession(active, 'bridge-closed');
                }
            });
        },
        disconnect() {
            if (session) endSession(session, 'bridge-closed');
        },
    };
}
