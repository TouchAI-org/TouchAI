import { createRequire } from 'node:module';

import { afterEach, describe, expect, it } from 'vitest';

import { createWidgetSandboxDocument } from '@/components/widgets/sandbox';

const { JSDOM, VirtualConsole } = createRequire(import.meta.url)('jsdom') as typeof import('jsdom');
const frames: InstanceType<typeof JSDOM>[] = [];
const scrollbarOpacity = '--touchai-scrollbar-opacity';

function createFrame() {
    const frame = new JSDOM(createWidgetSandboxDocument('test-scope', ''), {
        runScripts: 'dangerously',
        pretendToBeVisual: true,
        virtualConsole: new VirtualConsole(),
    });
    frames.push(frame);
    return frame;
}

function render(
    frame: InstanceType<typeof JSDOM>,
    signature: string,
    scripts: Array<{ source?: string; src?: string }>
) {
    frame.window.dispatchEvent(
        new frame.window.MessageEvent('message', {
            source: frame.window as unknown as Window,
            data: {
                type: 'render',
                scopeId: 'test-scope',
                phase: 'ready',
                signature,
                html: '<button id="answer" data-widget-key="answer">Waiting</button>',
                scripts: scripts.map((script) => ({
                    source: '',
                    src: '',
                    attributes: [],
                    ...script,
                })),
            },
        })
    );
}

async function revealScrollbar(frame: InstanceType<typeof JSDOM>, content: HTMLElement) {
    content.dispatchEvent(new frame.window.Event('scroll'));
    await vi.waitFor(() => expect(content.style.getPropertyValue(scrollbarOpacity)).not.toBe(''));
}

afterEach(() => frames.splice(0).forEach((frame) => frame.window.close()));

describe('given a generated widget is updated in its isolated execution frame', () => {
    it('user gets widget edges aligned without an outer scrollbar gutter', () => {
        const frame = createFrame();
        const html = frame.window.document.documentElement;

        expect(html.getAttribute('data-scrollbar')).toBe('hidden');
    });

    it('user keeps scrolling an updated widget and its scrollbar remains visible', async () => {
        const frame = createFrame();
        render(frame, 'first', []);
        const content = frame.window.document.getElementById('answer')!;
        await revealScrollbar(frame, content);
        render(frame, 'second', []);
        expect(frame.window.document.getElementById('answer')).toBe(content);
        await revealScrollbar(frame, content);
    });

    it('user scrollbar survives an update that arrives before the idle delay ends', async () => {
        const frame = createFrame();
        render(frame, 'first', []);
        const content = frame.window.document.getElementById('answer')!;
        await revealScrollbar(frame, content);
        render(frame, 'updated', []);
        // No further scroll: the runtime-owned marker must outlive the reconciliation.
        await vi.waitFor(() =>
            expect(content.style.getPropertyValue(scrollbarOpacity)).not.toBe('')
        );
        frame.window.dispatchEvent(new frame.window.Event('pagehide'));
        expect(content.style.getPropertyValue(scrollbarOpacity)).toBe('');
    });

    it('user gets the application motion policy applied inside the widget', () => {
        const frame = createFrame();
        const html = frame.window.document.documentElement;

        frame.window.dispatchEvent(
            new frame.window.MessageEvent('message', {
                source: frame.window as unknown as Window,
                data: {
                    type: 'scrollbarPreferences',
                    scopeId: 'test-scope',
                    scale: '0.65',
                    reduced: true,
                },
            })
        );
        expect(html.style.getPropertyValue('--motion-duration-scale')).toBe('0.65');
        expect(html.hasAttribute('data-reduced-motion')).toBe(true);

        frame.window.dispatchEvent(
            new frame.window.MessageEvent('message', {
                source: frame.window as unknown as Window,
                data: {
                    type: 'scrollbarPreferences',
                    scopeId: 'test-scope',
                    scale: '1',
                    reduced: false,
                },
            })
        );
        expect(html.style.getPropertyValue('--motion-duration-scale')).toBe('1');
        expect(html.hasAttribute('data-reduced-motion')).toBe(false);
    });

    it('user scrolling an isolated widget gets the same idle scrollbar behavior as the application', async () => {
        const frame = createFrame();
        render(frame, 'scrollable', []);
        const content = frame.window.document.getElementById('answer')!;
        expect(content.style.getPropertyValue(scrollbarOpacity)).toBe('');
        await revealScrollbar(frame, content);
        frame.window.dispatchEvent(new frame.window.Event('pagehide'));
        expect(content.style.getPropertyValue(scrollbarOpacity)).toBe('');
        content.dispatchEvent(new frame.window.Event('scroll'));
        expect(content.style.getPropertyValue(scrollbarOpacity)).toBe('');
    });

    it('user gets newly initialized behavior when updated scripts reuse lexical names', () => {
        const frame = createFrame();
        render(frame, 'one', [
            {
                source: "const answer = 1; document.getElementById('answer').onclick = () => window.sendPrompt(String(answer));",
            },
        ]);
        const button = frame.window.document.getElementById('answer')!;
        const prompts: string[] = [];
        Object.assign(frame.window, { sendPrompt: (text: string) => prompts.push(text) });
        button.click();
        render(frame, 'two', [
            {
                source: "const answer = 2; document.getElementById('answer').onclick = () => window.sendPrompt(String(answer));",
            },
        ]);
        expect(frame.window.document.getElementById('answer')).toBe(button);
        button.click();
        expect(prompts).toEqual(['1', '2']);
    });

    it('user gets one completed initialization when an identical update arrives during a library download', async () => {
        const frame = createFrame();
        const scripts = [
            { src: 'https://cdn.jsdelivr.net/test.js' },
            {
                source: "document.getElementById('answer').textContent = 'Ready'; window.initializations = (window.initializations || 0) + 1;",
            },
        ];
        render(frame, 'same', scripts);
        render(frame, 'same', scripts);
        frame.window.document
            .querySelector('script[src]')!
            .dispatchEvent(new frame.window.Event('load'));
        await Promise.resolve();
        expect(frame.window.document.getElementById('answer')?.textContent).toBe('Ready');
        expect(Reflect.get(frame.window, 'initializations')).toBe(1);
        render(frame, 'same', scripts);
        expect(frame.window.document.getElementById('answer')?.textContent).toBe('Ready');
        expect(Reflect.get(frame.window, 'initializations')).toBe(1);
    });

    it('user gets only the latest initialization when a changed update replaces a pending download', async () => {
        const frame = createFrame();
        render(frame, 'old', [
            { src: 'https://cdn.jsdelivr.net/test.js' },
            { source: "document.getElementById('answer').textContent = 'Old';" },
        ]);
        const pending = frame.window.document.querySelector('script[src]')!;
        render(frame, 'new', [
            { source: "document.getElementById('answer').textContent = 'New';" },
        ]);
        pending.dispatchEvent(new frame.window.Event('load'));
        await Promise.resolve();
        expect(frame.window.document.getElementById('answer')?.textContent).toBe('New');
    });
});
