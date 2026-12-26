// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

// Runs in the opaque guest frame. Imported as text, never evaluated by the host.
(() => {
    const script = document.currentScript;
    const configuration = JSON.parse(script.getAttribute('data-miniapp-bootstrap'));
    script.removeAttribute('data-miniapp-bootstrap');
    const channel = 'touchai-visual-reply';
    const nonce = configuration.nonce;
    const root = document.documentElement;
    const original = new Map();
    const applied = new Map();
    let disposed = false;
    let resizeFrame = 0;
    let previousHeight = -1;
    const pending = new Map();
    const themeSubscriptions = new Set();
    let currentTheme = null;
    let themeSignature = '';
    const configurationSubscriptions = new Set();
    let configurationSnapshot = null;
    let configurationRead = null;
    let pendingConfiguration = null;

    const request = (method, params, signal) =>
        new Promise((resolve, reject) => {
            const cancellation = method === 'surface.open' ? 'SURFACE_CANCELLED' : 'AI_CANCELLED';
            if (disposed) {
                reject(new Error('INSTANCE_CLOSED'));
                return;
            }
            if (signal?.aborted) {
                reject(new Error(cancellation));
                return;
            }
            if (pending.size >= 32) {
                reject(new Error('MINIAPP_BUSY'));
                return;
            }
            let encoded;
            try {
                encoded = JSON.stringify(params);
                if (!encoded || new TextEncoder().encode(encoded).byteLength > 262144)
                    throw new Error();
            } catch {
                reject(new Error('INVALID_PARAMS'));
                return;
            }
            const id = crypto.randomUUID();
            const cancel = () => {
                const call = pending.get(id);
                if (!call) return;
                pending.delete(id);
                clearTimeout(call.timer);
                call.cleanup();
                reject(new Error(cancellation));
                if (!disposed && ['ai.request', 'surface.open'].includes(method))
                    void request(method === 'ai.request' ? 'ai.cancel' : 'surface.cancel', {
                        requestId: id,
                    }).catch(() =>
                        send(
                            'error',
                            method === 'ai.request'
                                ? 'AI_CANCEL_UNCONFIRMED'
                                : 'SURFACE_CANCEL_UNCONFIRMED'
                        )
                    );
            };
            const cleanup = () => signal?.removeEventListener('abort', cancel);
            const timer = ['files.select', 'files.export'].includes(method)
                ? null
                : setTimeout(
                      () => {
                          pending.delete(id);
                          cleanup();
                          reject(new Error('MINIAPP_TIMEOUT'));
                      },
                      ['ai.request', 'surface.open'].includes(method) ? 185000 : 10000
                  );
            pending.set(id, { resolve, reject, timer, cleanup });
            signal?.addEventListener('abort', cancel, { once: true });
            const message = {
                channel: 'touchai-miniapp',
                nonce,
                type: 'request',
                id,
                method,
                params: JSON.parse(encoded),
            };
            try {
                if (parent !== window) parent.postMessage(message, '*');
                else window.chrome.webview.postMessage(JSON.stringify(message));
            } catch {
                clearTimeout(timer);
                cleanup();
                pending.delete(id);
                reject(new Error('RUNTIME_UNAVAILABLE'));
            }
        });
    const receiveResponse = (message) => {
        if (
            !message ||
            message.channel !== 'touchai-miniapp' ||
            message.nonce !== nonce ||
            message.type !== 'response' ||
            typeof message.id !== 'string' ||
            typeof message.ok !== 'boolean'
        )
            return;
        const call = pending.get(message.id);
        if (!call) return;
        pending.delete(message.id);
        clearTimeout(call.timer);
        call.cleanup();
        if (message.ok) call.resolve(freeze(message.value));
        else
            call.reject(
                new Error(
                    typeof message.code === 'string' && /^[A-Z_]{1,64}$/u.test(message.code)
                        ? message.code
                        : 'MINIAPP_FAILED'
                )
            );
    };

    const freeze = (value) => {
        if (value && typeof value === 'object') {
            Object.values(value).forEach(freeze);
            Object.freeze(value);
        }
        return value;
    };
    const deliverConfiguration = (subscription, value) => {
        if (
            disposed ||
            !configurationSubscriptions.has(subscription) ||
            subscription.generation >= value.generation
        )
            return;
        subscription.generation = value.generation;
        try {
            subscription.listener(value);
        } catch {
            send('error', 'MINIAPP_CONFIGURATION_LISTENER_ERROR');
        }
    };
    const readConfiguration = () => {
        if (disposed) return Promise.reject(new Error('INSTANCE_CLOSED'));
        if (configurationRead) return configurationRead;
        configurationRead = (async () => {
            do {
                pendingConfiguration = null;
                const value = await request('configuration.read', {});
                if (disposed) throw new Error('INSTANCE_CLOSED');
                if (
                    !value ||
                    typeof value !== 'object' ||
                    Object.keys(value).sort().join(',') !== 'generation,schemaDigest,value' ||
                    !/^sha256:[a-f0-9]{64}$/u.test(value.schemaDigest) ||
                    !Number.isSafeInteger(value.generation) ||
                    value.generation < 0 ||
                    !value.value ||
                    typeof value.value !== 'object' ||
                    Array.isArray(value.value) ||
                    new TextEncoder().encode(JSON.stringify(value)).byteLength > 262144 ||
                    (configurationSnapshot &&
                        (value.schemaDigest !== configurationSnapshot.schemaDigest ||
                            value.generation < configurationSnapshot.generation))
                )
                    throw new Error('INVALID_SNAPSHOT');
                configurationSnapshot = value;
                for (const subscription of [...configurationSubscriptions])
                    deliverConfiguration(subscription, value);
            } while (
                pendingConfiguration &&
                configurationSnapshot.schemaDigest === pendingConfiguration.schemaDigest &&
                configurationSnapshot.generation < pendingConfiguration.generation &&
                configurationSubscriptions.size
            );
            return configurationSnapshot;
        })()
            .catch((error) => {
                configurationSubscriptions.clear();
                configurationSnapshot = null;
                throw error;
            })
            .finally(() => {
                configurationRead = null;
            });
        return configurationRead;
    };
    const receiveConfiguration = (message) => {
        if (
            disposed ||
            !configurationSubscriptions.size ||
            !message ||
            message.channel !== 'touchai-miniapp' ||
            message.nonce !== nonce ||
            message.type !== 'configuration-changed' ||
            !/^sha256:[a-f0-9]{64}$/u.test(message.schemaDigest) ||
            !Number.isSafeInteger(message.generation) ||
            message.generation < 1 ||
            (configurationSnapshot &&
                (configurationSnapshot.schemaDigest !== message.schemaDigest ||
                    message.generation <= configurationSnapshot.generation))
        )
            return;
        if (
            !pendingConfiguration ||
            pendingConfiguration.schemaDigest !== message.schemaDigest ||
            pendingConfiguration.generation < message.generation
        )
            pendingConfiguration = {
                schemaDigest: message.schemaDigest,
                generation: message.generation,
            };
        if (!configurationRead)
            void readConfiguration().catch(() =>
                send('error', 'MINIAPP_CONFIGURATION_UNAVAILABLE')
            );
    };
    const sdk = {
        apiVersion: '1.0.0',
        ui: { mount: (...args) => window.TouchAIMiniappUI.mount(...args) },
        parameters: configuration.parameters,
        mode: configuration.mode,
        fixedKeys: configuration.fixedKeys || [],
        input: configuration.input || null,
        theme: {
            getSnapshot: () => currentTheme,
            subscribe: (listener) => {
                if (disposed) throw new Error('INSTANCE_CLOSED');
                if (typeof listener !== 'function') throw new Error('INVALID_PARAMS');
                if (themeSubscriptions.size >= 32) throw new Error('MINIAPP_BUSY');
                const subscription = { listener };
                themeSubscriptions.add(subscription);
                return () => themeSubscriptions.delete(subscription);
            },
        },
    };
    if (configuration.rpc) {
        sdk.configuration = {
            read: readConfiguration,
            subscribe: async (listener) => {
                if (disposed) throw new Error('INSTANCE_CLOSED');
                if (typeof listener !== 'function') throw new Error('INVALID_PARAMS');
                if (configurationSubscriptions.size >= 32) throw new Error('MINIAPP_BUSY');
                const subscription = { listener, generation: -1 };
                configurationSubscriptions.add(subscription);
                try {
                    const value = await readConfiguration();
                    if (disposed) throw new Error('INSTANCE_CLOSED');
                    deliverConfiguration(subscription, value);
                } catch (error) {
                    configurationSubscriptions.delete(subscription);
                    throw error;
                }
                return () => configurationSubscriptions.delete(subscription);
            },
        };
        sdk.storage = {
            read: (scope = 'instance') => request('storage.read', { scope }),
            write: (value, options) =>
                request('storage.write', {
                    scope: options?.scope || 'instance',
                    expectedGeneration: options?.expectedGeneration,
                    value,
                }),
        };
        sdk.network = { request: (options) => request('network.request', options) };
        sdk.monitor = { read: () => request('monitor.read', {}) };
        sdk.ai = { request: (options, control) => request('ai.request', options, control?.signal) };
        sdk.surface = {
            open: (options, control) => request('surface.open', options, control?.signal),
        };
        sdk.notifications = { send: (options) => request('notifications.send', options) };
        sdk.conversation = { publish: (options) => request('conversation.publish', options) };
        sdk.files = {
            select: () => request('files.select', {}),
            read: (options) => request('files.read', options),
            release: (options) => request('files.release', options),
            export: (options) => request('files.export', options),
        };
    }
    Object.defineProperty(window, 'touchai', {
        value: freeze(sdk),
        configurable: false,
        writable: false,
    });

    const send = (type, value) => {
        if (!disposed) parent.postMessage({ channel, nonce, type, value }, '*');
    };
    const declaration = (name) => ({
        value: root.style.getPropertyValue(name),
        priority: root.style.getPropertyPriority(name),
    });
    const restore = (name) => {
        const current = declaration(name);
        const last = applied.get(name);
        if (last && current.value === last.value && current.priority === last.priority) {
            const previous = original.get(name);
            if (previous.value) root.style.setProperty(name, previous.value, previous.priority);
            else root.style.removeProperty(name);
        }
        applied.delete(name);
        original.delete(name);
    };
    const applyTheme = (snapshot) => {
        if (disposed || !snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot))
            return;
        const metadata = snapshot.$miniapp;
        const known = [
            '--touchai-color-canvas',
            '--touchai-color-surface',
            '--touchai-color-text',
            '--touchai-color-text-muted',
            '--touchai-color-border',
            '--touchai-color-accent',
            '--touchai-color-focus',
            '--touchai-font-sans',
            '--touchai-font-mono',
            '--touchai-radius-control',
            '--touchai-radius-card',
        ];
        if (
            Object.hasOwnProperty.call(snapshot, '$miniapp') &&
            (!metadata ||
                typeof metadata !== 'object' ||
                Array.isArray(metadata) ||
                Object.keys(metadata).sort().join(',') !==
                    'contractVersion,locale,mode,reducedMotion,revision,tokens' ||
                metadata.contractVersion !== 1 ||
                !['light', 'dark'].includes(metadata.mode) ||
                typeof metadata.revision !== 'string' ||
                !/^[a-zA-Z0-9._:-]{1,96}$/u.test(metadata.revision) ||
                typeof metadata.locale !== 'string' ||
                !/^[a-zA-Z0-9-]{2,32}$/u.test(metadata.locale) ||
                typeof metadata.reducedMotion !== 'boolean' ||
                !metadata.tokens ||
                typeof metadata.tokens !== 'object' ||
                Array.isArray(metadata.tokens) ||
                Object.keys(metadata.tokens).some((name) => !known.includes(name)))
        )
            return;
        const values = new Map();
        const parser = document.createElement('span').style;
        const candidates = metadata
            ? Object.entries(metadata.tokens)
            : Object.entries(configuration.aliases).flatMap(([name, sharedName]) =>
                  Object.prototype.hasOwnProperty.call(snapshot, sharedName)
                      ? [[name, snapshot[sharedName]]]
                      : []
              );
        for (const [name, source] of candidates) {
            if (typeof source !== 'string' || source.length > 512) return;
            const value = source.replace(/[\r\n\t]/gu, ' ').trim();
            if (
                !value ||
                /[;{}<>\\!]/u.test(value) ||
                value.includes('/*') ||
                /\b(?:var|env|attr|url|expression)\s*\(/iu.test(value) ||
                /^(?:inherit|initial|unset|revert|revert-layer|currentcolor)$/iu.test(value) ||
                Array.from(value).some(
                    (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127
                )
            )
                return;
            const property = name.startsWith('--touchai-color-')
                ? 'color'
                : name.startsWith('--touchai-font-')
                  ? 'font-family'
                  : 'border-radius';
            parser.removeProperty(property);
            parser.setProperty(property, value);
            if (!parser.getPropertyValue(property)) return;
            values.set(name, value);
        }
        if (configuration.bindTheme) {
            for (const name of applied.keys()) if (!values.has(name)) restore(name);
            for (const [name, value] of values) {
                if (!original.has(name)) original.set(name, declaration(name));
                root.style.setProperty(name, value);
                applied.set(name, declaration(name));
            }
        }
        if (metadata) {
            const next = {
                contractVersion: 1,
                revision: metadata.revision,
                mode: metadata.mode,
                locale: metadata.locale,
                reducedMotion: metadata.reducedMotion,
                tokens: Object.fromEntries(values),
            };
            const signature = JSON.stringify(next);
            if (signature === themeSignature) return;
            themeSignature = signature;
            currentTheme = freeze(next);
            if (configuration.bindTheme) window.TouchAIMiniappUI?.applyTheme(currentTheme);
            for (const subscription of [...themeSubscriptions]) {
                if (disposed || !themeSubscriptions.has(subscription)) continue;
                try {
                    subscription.listener(currentTheme);
                } catch {
                    send('error', 'MINIAPP_THEME_LISTENER_ERROR');
                }
            }
        }
    };
    const receiveTheme = (message) => {
        if (
            !message ||
            message.channel !== channel ||
            message.nonce !== nonce ||
            message.type !== 'theme'
        )
            return;
        applyTheme(message.value);
    };
    const onMessage = (event) => {
        if (event.source !== parent) return;
        receiveResponse(event.data);
        receiveTheme(event.data);
        receiveConfiguration(event.data);
    };
    const onNativeMessage = (event) => {
        receiveResponse(event.data);
        receiveTheme(event.data);
        receiveConfiguration(event.data);
    };
    const resize = () => {
        if (disposed || resizeFrame) return;
        resizeFrame = requestAnimationFrame(() => {
            resizeFrame = 0;
            const height = Math.min(
                Math.max(root.scrollHeight, document.body?.scrollHeight || 0),
                1200
            );
            if (height !== previousHeight) {
                previousHeight = height;
                send('resize', height);
            }
        });
    };
    const onError = () => send('error', 'MINIAPP_SCRIPT_ERROR');
    const onRejection = () => send('error', 'MINIAPP_SCRIPT_REJECTED');
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
    const ready = () => {
        if (disposed) return;
        observer?.observe(root);
        if (document.body) observer?.observe(document.body);
        resize();
        send('ready', true);
    };
    const dispose = () => {
        if (disposed) return;
        disposed = true;
        observer?.disconnect();
        if (resizeFrame) cancelAnimationFrame(resizeFrame);
        removeEventListener('message', onMessage);
        removeEventListener('error', onError);
        removeEventListener('unhandledrejection', onRejection);
        removeEventListener('load', resize);
        document.removeEventListener('DOMContentLoaded', ready);
        removeEventListener('pagehide', dispose);
        if (configuration.rpc && parent === window)
            window.chrome?.webview?.removeEventListener('message', onNativeMessage);
        for (const call of pending.values()) {
            clearTimeout(call.timer);
            call.cleanup();
            call.reject(new Error('INSTANCE_CLOSED'));
        }
        pending.clear();
        themeSubscriptions.clear();
        configurationSubscriptions.clear();
        configurationSnapshot = null;
        for (const name of applied.keys()) restore(name);
    };

    applyTheme(configuration.theme);
    addEventListener('message', onMessage);
    addEventListener('error', onError);
    addEventListener('unhandledrejection', onRejection);
    addEventListener('load', resize);
    addEventListener('pagehide', dispose, { once: true });
    if (configuration.rpc && parent === window)
        window.chrome?.webview?.addEventListener('message', onNativeMessage);
    if (document.readyState === 'loading')
        document.addEventListener('DOMContentLoaded', ready, { once: true });
    else ready();
})();
