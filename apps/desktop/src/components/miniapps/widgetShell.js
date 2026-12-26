// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

// The native-owned shell is a separate opaque origin from its single guest frame.
(() => {
    const script = document.currentScript;
    const config = JSON.parse(script.getAttribute('data-widget-shell'));
    script.remove();
    const frame = document.getElementById('app');
    const move = document.getElementById('move');
    const close = document.getElementById('close');
    const error = document.getElementById('error');
    const root = document.documentElement;
    let disposed = false;
    let readyTimer;
    const send = (payload) => {
        if (!disposed)
            window.chrome.webview.postMessage(
                JSON.stringify({ channel: 'touchai-widget-shell', nonce: config.nonce, payload })
            );
    };
    const reportStyle = () => {
        const radius = Number.parseFloat(getComputedStyle(document.body).borderTopLeftRadius);
        if (Number.isFinite(radius)) send({ action: 'style', radius });
    };
    const tokens = {
        '--touchai-color-text-primary': ['--color-text-primary', 'color'],
        '--touchai-color-surface-raised': ['--color-surface-raised', 'color'],
        '--touchai-color-border-subtle': ['--color-window-border', 'color'],
        '--touchai-color-focus': ['--color-focus', 'color'],
        '--touchai-font-sans': ['--font-sans', 'font-family'],
        '--touchai-radius-card': ['--radius-card', 'border-radius'],
        '--touchai-radius-control': ['--radius-control', 'border-radius'],
    };
    const applyTheme = (theme, announce = true) => {
        if (!theme || typeof theme !== 'object' || Array.isArray(theme)) return;
        for (const [name, [property, kind]] of Object.entries(tokens)) {
            const value = theme[name];
            if (value === undefined) {
                root.style.removeProperty(property);
                continue;
            }
            if (
                typeof value !== 'string' ||
                value.length > 512 ||
                /[;{}<>\\!\n\r]|\/\*|\b(?:var|env|attr|url|expression)\s*\(/iu.test(value) ||
                !CSS.supports(kind, value)
            )
                continue;
            // Native clipping supports a bounded, circular radius in CSS pixels.
            if (kind === 'border-radius') {
                const match = /^(\d+(?:\.\d+)?)(px|rem)$/u.exec(value.trim());
                if (!match) continue;
                const pixels = Number(match[1]) * (match[2] === 'rem' ? 16 : 1);
                if (pixels < 4 || pixels > 32) continue;
                root.style.setProperty(property, `${pixels}px`);
            } else root.style.setProperty(property, value);
        }
        if (announce) reportStyle();
    };
    const onGuest = (event) => {
        const message = event.data;
        if (
            disposed ||
            event.source !== frame.contentWindow ||
            !message ||
            message.nonce !== config.guestNonce
        )
            return;
        if (message.channel === 'touchai-visual-reply') {
            if (message.type === 'ready') clearTimeout(readyTimer);
            else if (message.type === 'error') onError();
            return;
        }
        if (message.channel !== 'touchai-miniapp' || message.type !== 'request') return;
        try {
            const encoded = JSON.stringify(message);
            if (new TextEncoder().encode(encoded).byteLength <= 262144)
                send({ action: 'rpc', request: message });
        } catch {
            // Unserializable guest messages do not acquire host authority.
        }
    };
    const onNative = (event) => {
        const message = event.data;
        if (disposed || !message || message.nonce !== config.guestNonce) return;
        if (message.channel === 'touchai-visual-reply' && message.type === 'theme') {
            applyTheme(message.value);
            frame.contentWindow.postMessage(message, '*');
        } else if (
            message.channel === 'touchai-miniapp' &&
            ['response', 'configuration-changed'].includes(message.type)
        ) {
            frame.contentWindow.postMessage(message, '*');
        }
    };
    const onDrag = (event) => {
        if (event.isTrusted && event.button === 0) {
            event.preventDefault();
            move.focus();
            send({ action: 'drag' });
        }
    };
    const onMove = (event) => {
        const direction = {
            ArrowLeft: 'left',
            ArrowRight: 'right',
            ArrowUp: 'up',
            ArrowDown: 'down',
        }[event.key];
        if (event.isTrusted && direction) {
            event.preventDefault();
            send({ action: 'move', direction });
        }
    };
    const onClose = (event) => {
        if (event.isTrusted) send({ action: 'close' });
    };
    const onError = () => {
        clearTimeout(readyTimer);
        error.hidden = false;
        frame.hidden = true;
    };
    const dispose = () => {
        disposed = true;
        clearTimeout(readyTimer);
        removeEventListener('message', onGuest);
        removeEventListener('resize', reportStyle);
        window.chrome.webview.removeEventListener('message', onNative);
        move.removeEventListener('pointerdown', onDrag);
        move.removeEventListener('keydown', onMove);
        close.removeEventListener('click', onClose);
        frame.removeEventListener('error', onError);
    };
    root.lang = config.locale;
    document.title = config.title;
    document.getElementById('title').textContent = config.title;
    move.setAttribute('aria-label', config.labels.move);
    move.title = config.labels.moveHint;
    close.setAttribute('aria-label', config.labels.close);
    close.title = config.labels.close;
    error.textContent = config.labels.failed;
    frame.title = config.title;
    applyTheme(config.theme, false);
    move.addEventListener('pointerdown', onDrag);
    move.addEventListener('keydown', onMove);
    close.addEventListener('click', onClose);
    frame.addEventListener('error', onError);
    addEventListener('message', onGuest);
    addEventListener('resize', reportStyle);
    window.chrome.webview.addEventListener('message', onNative);
    addEventListener('pagehide', dispose, { once: true });
    readyTimer = setTimeout(onError, 10000);
    frame.src = config.guestUrl;
    send({
        action: 'ready',
        radius: Number.parseFloat(getComputedStyle(document.body).borderTopLeftRadius),
    });
})();
