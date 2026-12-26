import { JSDOM } from 'jsdom';
import { afterEach, expect, it } from 'vitest';

import html from '@/components/miniapps/widgetShell.html?raw';
import script from '@/components/miniapps/widgetShell.js?raw';
import labels from '@/i18n/miniappChrome.json';
import primitive from '@/styles/tokens/primitive.css?raw';
import semantic from '@/styles/tokens/semantic.css?raw';

const windows: JSDOM[] = [];
afterEach(() => windows.splice(0).forEach((dom) => dom.window.close()));

function open(locale: keyof typeof labels = 'en-US', title = 'Stock monitor') {
    const sent: Record<string, unknown>[] = [];
    let receive: ((event: { data: unknown }) => void) | undefined;
    const config = JSON.stringify({
        nonce: 'host-only',
        guestNonce: 'guest',
        guestUrl: 'https://miniapp-guest.invalid/index.html',
        title,
        locale,
        labels: labels[locale],
        theme: {},
    })
        .replace(/&/gu, '&amp;')
        .replace(/"/gu, '&quot;')
        .replace(/</gu, '&lt;')
        .replace(/>/gu, '&gt;');
    const dom = new JSDOM(
        html
            .replace(
                '<style>',
                `<style>${(primitive + semantic).replace(/@theme/gu, ':root')}</style><style>`
            )
            .replace('</body>', `<script data-widget-shell="${config}">${script}</script></body>`),
        {
            url: 'https://miniapp-shell-test.invalid/index.html',
            runScripts: 'dangerously',
            pretendToBeVisual: true,
            beforeParse(window) {
                Object.defineProperty(window, 'TextEncoder', { value: TextEncoder });
                Object.defineProperty(window, 'CSS', {
                    value: {
                        supports: (property: string, value: string) => {
                            const style = window.document.createElement('span').style;
                            style.setProperty(property, value);
                            return !!style.getPropertyValue(property);
                        },
                    },
                });
                Object.defineProperty(window, 'chrome', {
                    value: {
                        webview: {
                            postMessage: (data: string) => sent.push(JSON.parse(data)),
                            addEventListener: (_name: string, callback: typeof receive) => {
                                receive = callback;
                            },
                            removeEventListener: () => {
                                receive = undefined;
                            },
                        },
                    },
                });
            },
        }
    );
    windows.push(dom);
    const frame = dom.window.document.querySelector('iframe')!;
    const post = (data: unknown, source: unknown = frame.contentWindow) => {
        const event = new dom.window.MessageEvent('message', { data });
        Object.defineProperty(event, 'source', { value: source });
        dom.window.dispatchEvent(event);
    };
    return { dom, frame, sent, post, receive: (data: unknown) => receive?.({ data }) };
}

it('user given a widget in either language when it opens then sees named host controls and an isolated application', () => {
    for (const locale of ['en-US', 'zh-CN'] as const) {
        const { dom, frame } = open(locale, '<img src=x onerror=alert(1)>');
        expect(dom.window.document.documentElement.lang).toBe(locale);
        expect(dom.window.document.querySelector('#title')!.textContent).toBe(
            '<img src=x onerror=alert(1)>'
        );
        expect(dom.window.document.querySelector('#title img')).toBeNull();
        expect(dom.window.document.querySelector('#close')!.getAttribute('aria-label')).toBe(
            labels[locale].close
        );
        expect(dom.window.document.querySelector('#move')!.getAttribute('aria-label')).toBe(
            labels[locale].move
        );
        expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
        expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
        expect(frame.src).toBe('https://miniapp-guest.invalid/index.html');
    }
});

it('user given hostile frame messages when they request window controls or forge identities then no native action is authorized', () => {
    const { dom, post, sent } = open();
    sent.length = 0;
    post({ channel: 'touchai-widget-shell', nonce: 'host-only', payload: { action: 'close' } });
    post({ channel: 'touchai-miniapp', nonce: 'another', type: 'request', method: 'storage.read' });
    post(
        { channel: 'touchai-miniapp', nonce: 'guest', type: 'request', method: 'storage.read' },
        {}
    );
    dom.window.document.querySelector<HTMLButtonElement>('#close')!.click();
    expect(sent).toEqual([]);
    post({
        channel: 'touchai-miniapp',
        nonce: 'guest',
        type: 'request',
        method: 'storage.read',
        params: {},
        id: 'call',
    });
    expect(sent).toEqual([
        {
            channel: 'touchai-widget-shell',
            nonce: 'host-only',
            payload: {
                action: 'rpc',
                request: {
                    channel: 'touchai-miniapp',
                    nonce: 'guest',
                    type: 'request',
                    method: 'storage.read',
                    params: {},
                    id: 'call',
                },
            },
        },
    ]);
});

it('user given an open widget when the host theme changes then keeps the same document and ignores guest theme injection', () => {
    const { dom, frame, receive, post } = open();
    const document = frame.contentDocument;
    receive({
        channel: 'touchai-visual-reply',
        nonce: 'guest',
        type: 'theme',
        value: { '--touchai-color-text-primary': 'rgb(1, 2, 3)', '--touchai-radius-card': '1rem' },
    });
    expect(dom.window.document.documentElement.style.getPropertyValue('--color-text-primary')).toBe(
        'rgb(1, 2, 3)'
    );
    expect(dom.window.document.documentElement.style.getPropertyValue('--radius-card')).toBe(
        '16px'
    );
    expect(frame.contentDocument).toBe(document);
    post({
        channel: 'touchai-visual-reply',
        nonce: 'guest',
        type: 'theme',
        value: { '--touchai-color-text-primary': 'red' },
    });
    receive({
        channel: 'touchai-visual-reply',
        nonce: 'wrong',
        type: 'theme',
        value: { '--touchai-color-text-primary': 'red' },
    });
    expect(dom.window.document.documentElement.style.getPropertyValue('--color-text-primary')).toBe(
        'rgb(1, 2, 3)'
    );
    receive({
        channel: 'touchai-visual-reply',
        nonce: 'guest',
        type: 'theme',
        value: {
            '--touchai-color-text-primary': 'url(https://example.com)',
            '--touchai-radius-card': '999px',
        },
    });
    expect(dom.window.document.documentElement.style.getPropertyValue('--color-text-primary')).toBe(
        'rgb(1, 2, 3)'
    );
    expect(dom.window.document.documentElement.style.getPropertyValue('--radius-card')).toBe(
        '16px'
    );
});

it('user given a closing widget when a late guest message arrives then no new request is relayed', () => {
    const { dom, post, sent } = open();
    dom.window.dispatchEvent(new dom.window.Event('pagehide'));
    sent.length = 0;
    post({ channel: 'touchai-miniapp', nonce: 'guest', type: 'request', method: 'storage.read' });
    expect(sent).toEqual([]);
});

it('user given a failed application when its authenticated error arrives then sees an error and can still reach the host controls', () => {
    const { dom, post } = open('zh-CN');
    const error = dom.window.document.querySelector<HTMLParagraphElement>('#error')!;
    post({ channel: 'touchai-visual-reply', nonce: 'wrong', type: 'error' });
    expect(error.hidden).toBe(true);
    post({ channel: 'touchai-visual-reply', nonce: 'guest', type: 'error' });
    expect(error.hidden).toBe(false);
    expect(error.textContent).toBe(labels['zh-CN'].failed);
    post({ channel: 'touchai-visual-reply', nonce: 'guest', type: 'ready' });
    expect(error.hidden).toBe(false);
    expect(dom.window.document.querySelector<HTMLButtonElement>('#close')!.disabled).toBe(false);
});
