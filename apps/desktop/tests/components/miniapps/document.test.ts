import { type DOMWindow, JSDOM } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createMiniappFrameSource, createMiniappSrcdoc } from '@/components/miniapps/document';
import type { VisualReplyThemeSnapshot } from '@/utils/visualReply/theme';

const nonce = 'miniapp-229-test';
const windows: JSDOM[] = [];
const theme: VisualReplyThemeSnapshot = {
    '--touchai-color-text-primary': '#222222',
    '--touchai-color-surface-raised': '#ffffff',
    '--touchai-font-sans': 'serif',
};

function render(
    html: string,
    options: { parameters?: Record<string, unknown>; bindTheme?: boolean } = {}
) {
    const source = createMiniappFrameSource({ html, ...options });
    return createMiniappSrcdoc(source, nonce, theme);
}

function run(html: string, options: Parameters<typeof render>[1] = {}) {
    const messages: unknown[] = [];
    const parent = { postMessage: (value: unknown) => messages.push(value) };
    const dom = new JSDOM(render(html, options), {
        runScripts: 'dangerously',
        pretendToBeVisual: true,
        beforeParse(window: DOMWindow) {
            Object.defineProperty(window, 'parent', { value: parent });
            window.ResizeObserver = class {
                observe() {}
                disconnect() {}
                unobserve() {}
            };
        },
    });
    windows.push(dom);
    const updateTheme = (value: unknown, source: unknown = parent, token = nonce) => {
        const event = new dom.window.MessageEvent('message', {
            data: { channel: 'touchai-visual-reply', nonce: token, type: 'theme', value },
        });
        Object.defineProperty(event, 'source', { value: source });
        dom.window.dispatchEvent(event);
    };
    return { window: dom.window, messages, updateTheme };
}

function token(window: DOMWindow, name = '--touchai-color-text') {
    return window.document.documentElement.style.getPropertyValue(name);
}

describe('given a Miniapp receives the versioned host theme', () => {
    const snapshot = {
        contractVersion: 1,
        revision: 'theme-1',
        mode: 'dark',
        locale: 'zh-CN',
        reducedMotion: true,
        tokens: { '--touchai-color-canvas': '#112233', '--touchai-color-text': '#ffffff' },
    };

    it('user receives immutable metadata and canvas changes while the current form keeps its identity', () => {
        const { window, updateTheme } = run(
            '<html lang="fr"><body><input value="retained"></body></html>'
        );
        const input = window.document.querySelector('input');
        const updates: unknown[] = [];
        const stop = window.touchai.theme.subscribe((value: unknown) => updates.push(value));
        updateTheme({ $miniapp: snapshot });
        const current = window.touchai.theme.getSnapshot();
        expect(current).toEqual(snapshot);
        expect(Object.isFrozen(current)).toBe(true);
        expect(Object.isFrozen(current.tokens)).toBe(true);
        expect(token(window, '--touchai-color-canvas')).toBe('#112233');
        expect(window.document.documentElement.hasAttribute('data-reduced-motion')).toBe(true);
        expect(window.document.querySelector('input')).toBe(input);
        expect(input?.value).toBe('retained');
        expect(window.document.documentElement.lang).toBe('fr');
        updateTheme({ $miniapp: snapshot });
        expect(updates).toEqual([snapshot]);
        stop();
        updateTheme({
            $miniapp: { ...snapshot, revision: 'theme-2', locale: 'en-US', reducedMotion: false },
        });
        expect(updates).toEqual([snapshot]);
        expect(window.touchai.theme.getSnapshot().locale).toBe('en-US');
        expect(window.document.documentElement.hasAttribute('data-reduced-motion')).toBe(false);
    });

    it('user keeps the last complete snapshot when metadata or a token is invalid or the document is stale', () => {
        const { window, updateTheme } = run('<p>App</p>');
        updateTheme({ $miniapp: snapshot });
        for (const invalid of [
            { ...snapshot, contractVersion: 2 },
            { ...snapshot, locale: 'bad_locale' },
            { ...snapshot, reducedMotion: 'yes' },
            { ...snapshot, tokens: { '--private': 'secret' } },
            { ...snapshot, tokens: { '--touchai-color-text': '12px' } },
        ])
            updateTheme({ $miniapp: invalid });
        updateTheme({ $miniapp: { ...snapshot, locale: 'en-US' } }, {}, nonce);
        updateTheme({ $miniapp: { ...snapshot, locale: 'en-US' } }, undefined, 'stale');
        expect(window.touchai.theme.getSnapshot()).toEqual(snapshot);
        expect(token(window)).toBe('#ffffff');
    });

    it('user can observe host preferences without binding CSS and releases bounded subscriptions on exit', () => {
        const { window, updateTheme } = run(
            '<html style="--touchai-color-text: tomato"><body></body></html>',
            { bindTheme: false }
        );
        const updates: unknown[] = [];
        const stops = Array.from({ length: 32 }, () =>
            window.touchai.theme.subscribe((value: unknown) => updates.push(value))
        );
        expect(() => window.touchai.theme.subscribe(() => {})).toThrow('MINIAPP_BUSY');
        stops[0]();
        window.touchai.theme.subscribe(() => {});
        updateTheme({ $miniapp: snapshot });
        expect(window.touchai.theme.getSnapshot()).toEqual(snapshot);
        expect(token(window)).toBe('tomato');
        expect(updates).toHaveLength(31);
        window.dispatchEvent(new window.Event('pagehide'));
        updateTheme({ $miniapp: { ...snapshot, locale: 'en-US' } });
        expect(updates).toHaveLength(31);
        expect(() => window.touchai.theme.subscribe(() => {})).toThrow('INSTANCE_CLOSED');
    });
});

afterEach(() => windows.splice(0).forEach((dom) => dom.window.close()));

describe('user opens a complete self-contained HTML application', () => {
    it('user given scrollable content when scrolling and exiting then sees the shared scrollbar state settle and stop reacting', async () => {
        const { window } = run('<section id="scrollable">Retained content</section>');
        const content = window.document.querySelector('section')!;
        expect(content.hasAttribute('data-scrollbar-scrolling')).toBe(false);
        content.dispatchEvent(new window.Event('scroll'));
        expect(content.hasAttribute('data-scrollbar-scrolling')).toBe(true);
        await vi.waitFor(
            () => expect(content.hasAttribute('data-scrollbar-scrolling')).toBe(false),
            {
                timeout: 1500,
            }
        );
        content.dispatchEvent(new window.Event('scroll'));
        expect(content.hasAttribute('data-scrollbar-scrolling')).toBe(true);
        window.dispatchEvent(new window.Event('pagehide'));
        expect(content.hasAttribute('data-scrollbar-scrolling')).toBe(false);
        content.dispatchEvent(new window.Event('scroll'));
        expect(content.hasAttribute('data-scrollbar-scrolling')).toBe(false);
        expect(content.textContent).toBe('Retained content');
    });

    it('user given active shared controls when a mount is rejected then keeps existing content and can reuse an unmounted slot', () => {
        const { window } = run('<main></main>');
        const mount: typeof import('@/components/miniapps/ui').mount = window.touchai.ui.mount;
        const roots = Array.from({ length: 9 }, () => {
            const root = window.document.createElement('section');
            window.document.querySelector('main')!.append(root);
            return root;
        });
        const setup = () => () => null;
        const stops = roots.slice(0, 8).map((root, index) =>
            mount(
                root,
                ({ h, Button }) =>
                    () =>
                        h(Button, {}, () => `Action ${index}`)
            )
        );
        expect(() => window.touchai.ui.mount('#missing', setup)).toThrow('INVALID_PARAMS');
        expect(() => window.touchai.ui.mount(document.createElement('div'), setup)).toThrow(
            'INVALID_PARAMS'
        );
        expect(() => window.touchai.ui.mount(roots[0], setup)).toThrow('MINIAPP_BUSY');
        expect(() => window.touchai.ui.mount(roots[8], setup)).toThrow('MINIAPP_BUSY');
        expect(window.document.querySelectorAll('button')).toHaveLength(8);
        expect(roots[0]!.textContent).toBe('Action 0');
        stops[0]!();
        stops[0]!();
        expect(roots[0]!.textContent).toBe('');
        mount(
            roots[8]!,
            ({ h, Button }) =>
                () =>
                    h(Button, {}, () => 'Replacement')
        );
        expect(window.document.querySelectorAll('button')).toHaveLength(8);
        expect(roots[8]!.textContent).toBe('Replacement');
    });

    it('user given shared TouchAI controls when typing and activating a button then keeps reactive input and disabled behavior inside the app', async () => {
        const { window, updateTheme } = run(`<main id="app"></main><script>
            touchai.ui.mount('#app', ({h, ref, Button, Input}) => {
                const name = ref('TouchAI');
                const count = ref(0);
                return () => h('section', {}, [
                    h(Input, {modelValue:name.value, 'aria-label':'Name',
                        'onUpdate:modelValue': value => name.value = value}),
                    h(Button, {variant:'outline', onClick:()=>count.value++}, ()=>'Add'),
                    h(Button, {disabled:true, onClick:()=>count.value++}, ()=>'Unavailable'),
                    h('output', {}, name.value + ': ' + count.value)
                ]);
            });
        </script>`);
        const input = window.document.querySelector('input')!;
        expect(input).not.toBeNull();
        input.value = 'My app';
        input.dispatchEvent(new window.Event('input', { bubbles: true }));
        window.document.querySelector('button')!.click();
        window.document.querySelectorAll('button')[1]!.click();
        await vi.waitFor(() =>
            expect(window.document.querySelector('output')?.textContent).toBe('My app: 1')
        );
        expect(window.document.querySelector('button')?.disabled).toBe(false);
        expect(window.document.querySelectorAll('button')[1]?.disabled).toBe(true);
        updateTheme({
            $miniapp: {
                contractVersion: 1,
                revision: 'shared-2',
                mode: 'dark',
                locale: 'en-US',
                reducedMotion: true,
                tokens: { '--touchai-color-text': '#eeeeee' },
            },
        });
        expect(window.document.querySelector('input')).toBe(input);
        expect(input.value).toBe('My app');
        expect(window.document.documentElement.style.getPropertyValue('--color-text-primary')).toBe(
            '#eeeeee'
        );
        expect(window.__TAURI_INTERNALS__).toBeUndefined();
        window.dispatchEvent(new window.Event('pagehide'));
        expect(window.document.querySelector('input')).toBeNull();
        expect(() => window.touchai.ui.mount('#app', () => () => null)).toThrow('INSTANCE_CLOSED');
    });

    it('user keeps document attributes, styles, forms and script behavior when the document is built', async () => {
        const { window, messages } =
            run(`<!doctype html><html lang="zh" class="app" style="--app-gap: 17px"><head>
            <title>Calculator</title><style>body { margin: 23px; font-family: monospace; }</style>
            </head><body class="own-layout"><form><input name="amount" value="12"></form>
            <output>0</output><script>document.querySelector('output').textContent = 2 + 3;</script></body></html>`);
        expect(window.document.documentElement.lang).toBe('zh');
        expect(window.document.documentElement.className).toBe('app');
        expect(window.document.body.className).toBe('own-layout');
        expect(window.document.querySelector('title')?.textContent).toBe('Calculator');
        expect(window.document.querySelector('input')?.value).toBe('12');
        expect(window.document.querySelector('output')?.textContent).toBe('5');
        expect(window.getComputedStyle(window.document.body).margin).toBe('23px');
        expect(window.document.querySelectorAll('style:not([data-touchai-ui])')).toHaveLength(1);
        await vi.waitFor(() =>
            expect(messages).toContainEqual({
                channel: 'touchai-visual-reply',
                nonce,
                type: 'ready',
                value: true,
            })
        );
    });

    it('user receives independent immutable parameters before application scripts execute', () => {
        const parameters = { term: 12, fixed: { currency: 'CNY' }, note: '</script><img src=x>' };
        const source = createMiniappFrameSource({
            html: '<output></output><script>document.querySelector("output").textContent = touchai.parameters.fixed.currency;</script>',
            parameters,
        });
        parameters.fixed.currency = 'USD';
        const dom = new JSDOM(createMiniappSrcdoc(source, nonce, theme), {
            runScripts: 'dangerously',
        });
        windows.push(dom);
        const sdk = dom.window.touchai;
        expect(dom.window.document.querySelector('output')?.textContent).toBe('CNY');
        expect(Object.isFrozen(sdk.parameters.fixed)).toBe(true);
        expect(sdk.parameters.note).toBe('</script><img src=x>');
        expect(dom.window.document.querySelector('img')).toBeNull();
        expect(sdk.apiVersion).toBe('1.0.0');
        expect(sdk.mode).toBeUndefined();
        expect(sdk.fixedKeys).toEqual([]);
        expect(Object.isFrozen(sdk.fixedKeys)).toBe(true);
        expect(sdk.input).toBeNull();
        expect(Object.isFrozen(sdk)).toBe(true);
        expect(sdk.storage).toBeUndefined();
        expect(sdk.notifications).toBeUndefined();
        expect(sdk.network).toBeUndefined();
        expect(sdk.request).toBeUndefined();
    });

    it('user retains interaction state and original theme overrides through theme changes and page exit', () => {
        const { window, updateTheme } =
            run(`<html style="--touchai-color-text: #121212 !important"><body>
            <button onclick="this.textContent = Number(this.textContent) + 1">0</button></body></html>`);
        window.document.querySelector('button')?.click();
        expect(token(window)).toBe('#222222');
        updateTheme({ '--touchai-color-text-primary': '#abcdef' });
        expect(token(window)).toBe('#abcdef');
        expect(window.document.querySelector('button')?.textContent).toBe('1');
        updateTheme({});
        expect(token(window)).toBe('#121212');
        expect(
            window.document.documentElement.style.getPropertyPriority('--touchai-color-text')
        ).toBe('important');
        updateTheme({ '--touchai-color-text-primary': '#ffffff' });
        window.dispatchEvent(new window.Event('pagehide'));
        expect(token(window)).toBe('#121212');
        updateTheme({ '--touchai-color-text-primary': '#000000' });
        expect(token(window)).toBe('#121212');
    });

    it('user keeps an opted-out application completely independent of host theme variables', () => {
        const { window, updateTheme } = run(
            '<html style="--touchai-color-text: tomato"><body></body></html>',
            { bindTheme: false }
        );
        updateTheme({ '--touchai-color-text-primary': '#abcdef' });
        expect(token(window)).toBe('tomato');
        expect(token(window, '--touchai-font-sans')).toBe('');
    });

    it('user rejects foreign, stale and invalid updates without partially changing application styles', () => {
        const { window, updateTheme } = run('<body></body>');
        updateTheme({ '--touchai-color-text-primary': '#abcdef' }, {});
        updateTheme({ '--touchai-color-text-primary': '#abcdef' }, undefined, 'old-document');
        updateTheme({
            '--touchai-color-text-primary': '#abcdef',
            '--touchai-font-sans': 'url(https://example.com/font)',
        });
        expect(token(window)).toBe('#222222');
        expect(token(window, '--touchai-font-sans')).toBe('serif');
        updateTheme({ '--touchai-color-text-primary': '#123456' });
        expect(token(window)).toBe('#123456');
    });

    it('user retains a later application-owned variable edit when the page is disposed', () => {
        const { window } = run('<html style="--touchai-color-text: red"><body></body></html>');
        window.document.documentElement.style.setProperty('--touchai-color-text', 'purple');
        window.dispatchEvent(new window.Event('pagehide'));
        expect(token(window)).toBe('purple');
    });

    it('user gets a restrictive policy before app content without inheriting its base URL or refresh directive', () => {
        const source = render(
            '<head><base href="https://example.com/"><meta http-equiv="refresh" content="0;url=https://example.com/"><style>body{margin:0}</style></head><body></body>'
        );
        const doc = new DOMParser().parseFromString(source, 'text/html');
        expect(doc.head.firstElementChild?.getAttribute('http-equiv')).toBe(
            'Content-Security-Policy'
        );
        const csp = doc.head.firstElementChild?.getAttribute('content');
        expect(csp).toContain("default-src 'none'");
        expect(csp).toContain("connect-src 'none'");
        expect(csp).toContain("frame-src 'none'");
        expect(csp).toContain("form-action 'none'");
        expect(csp).toContain("base-uri 'none'");
        expect(doc.querySelector('base')).toBeNull();
        expect(doc.querySelector('meta[http-equiv="refresh"]')).toBeNull();
    });

    it('user sees bounded construction errors for invalid documents, parameters or transport input', () => {
        for (const input of [
            { html: 'x'.repeat(1024 * 1024 + 1) },
            { html: '<p>x</p>', parameters: null },
            { html: '<p>x</p>', parameters: { callback: () => 1 } },
            { html: '<p>x</p>', bindTheme: 'yes' },
        ]) {
            expect(() => createMiniappFrameSource(input as never)).toThrow('INVALID_DOCUMENT');
        }
        expect(() => createMiniappSrcdoc('{}', nonce, theme)).toThrow('INVALID_DOCUMENT');
        expect(() => createMiniappSrcdoc('{', nonce, theme)).toThrow('INVALID_DOCUMENT');
        expect(() =>
            createMiniappSrcdoc(createMiniappFrameSource({ html: '<p>x</p>' }), '<script>', theme)
        ).toThrow('INVALID_DOCUMENT');
    });

    it('user rejects a missing document identity and excessive document structure before rendering', () => {
        const source = createMiniappFrameSource({ html: '<p>x</p>' });
        expect(() => createMiniappSrcdoc(source, undefined as never, theme)).toThrow(
            'INVALID_DOCUMENT'
        );
        for (const html of [
            '<div>'.repeat(100) + 'x' + '</div>'.repeat(100),
            '<p>x</p>'.repeat(10001),
        ]) {
            expect(() => render(html)).toThrow('INVALID_DOCUMENT');
        }
    });

    it('user gets script failures and promise rejections without sending exception contents to the host', () => {
        const { window, messages } = run('<p>App</p>');
        window.dispatchEvent(new window.ErrorEvent('error', { message: 'PRIVATE_VALUE' }));
        const event = new window.Event('unhandledrejection');
        Object.defineProperty(event, 'reason', { value: new Error('PRIVATE_REASON') });
        window.dispatchEvent(event);
        expect(messages).toContainEqual({
            channel: 'touchai-visual-reply',
            nonce,
            type: 'error',
            value: 'MINIAPP_SCRIPT_ERROR',
        });
        expect(messages).toContainEqual({
            channel: 'touchai-visual-reply',
            nonce,
            type: 'error',
            value: 'MINIAPP_SCRIPT_REJECTED',
        });
        expect(JSON.stringify(messages)).not.toContain('PRIVATE');
    });
});
