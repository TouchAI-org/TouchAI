import { JSDOM } from 'jsdom';
import ui from 'virtual:touchai-miniapp-ui';
import { afterEach, expect, it, vi } from 'vitest';

import guest from '@/components/miniapps/guest.js?raw';
import { parseMiniappManifest } from '@/modules/miniapps/manifest';
import { createMiniappParameterResolver } from '@/modules/miniapps/parameters';

import html from '../../../../../docs/miniapps/examples/monitors/app/index.html?raw';
import manifest from '../../../../../docs/miniapps/examples/monitors/manifest.json';

const windows: JSDOM[] = [];
afterEach(() => windows.splice(0).forEach((dom) => dom.window.close()));

function render(kind: 'stock' | 'reset', mode = 'standalone_tool') {
    const requests: Record<string, unknown>[] = [];
    const parent = { postMessage: (request: Record<string, unknown>) => requests.push(request) };
    const config = JSON.stringify({
        nonce: 'monitor-example',
        parameters: { label: 'Example', kind },
        mode,
        rpc: true,
        bindTheme: false,
        aliases: {},
    });
    const dom = new JSDOM(
        `<script>${ui}</script><script data-miniapp-bootstrap='${config}'>${guest}</script>${html}`,
        {
            runScripts: 'dangerously',
            pretendToBeVisual: true,
            beforeParse(window) {
                Object.defineProperty(window, 'parent', { value: parent });
                Object.defineProperty(window.navigator, 'language', { value: 'en-US' });
                window.Date.now = () => 1_000_000;
            },
        }
    );
    windows.push(dom);
    function reply(data: unknown, fetchedAt = 1_000_000, lastError: string | null = null) {
        const request = requests.filter((item) => item.method === 'monitor.read').pop()!;
        const event = new dom.window.MessageEvent('message', {
            data: {
                channel: 'touchai-miniapp',
                nonce: 'monitor-example',
                type: 'response',
                id: request.id,
                ok: true,
                value: {
                    enabled: true,
                    lastSuccess: { data, fetchedAt, sourceDate: null },
                    lastError,
                },
            },
        });
        Object.defineProperty(event, 'source', { value: parent });
        dom.window.dispatchEvent(event);
    }
    return { window: dom.window, reply };
}

it('user given the bundled monitoring package when opening either entry then can choose all three registered modes with validated fixed parameters', () => {
    const parsed = parseMiniappManifest(manifest, ['index.html']);
    for (const entry of parsed.contributes.entries) {
        expect(Object.keys(entry.modes)).toEqual([
            'desktop_widget',
            'standalone_tool',
            'conversation_app',
        ]);
        const resolve = createMiniappParameterResolver(entry.parameters!);
        const resolved = resolve(entry.id === 'stock' ? { threshold: 42 } : {}, {
            endpoint: 'https://api.example.com/status',
        });
        expect(resolved.endpoint).toBe('https://api.example.com/status');
    }
});

it('user given an expired expected reset time when the service has not confirmed then the reset monitor stays unconfirmed', async () => {
    const { window, reply } = render('reset', 'desktop_widget');
    reply({ resetConfirmed: false, resetAt: '1970-01-01T00:00:00Z' });
    await vi.waitFor(() =>
        expect(window.document.querySelector('output')?.textContent).toBe('Reset not confirmed')
    );
    expect(window.document.querySelector('details')?.hidden).toBe(true);
    window.document.querySelector<HTMLButtonElement>('#refresh')!.click();
    reply({ resetConfirmed: true, resetAt: '1970-01-01T00:00:00Z' });
    await vi.waitFor(() =>
        expect(window.document.querySelector('output')?.textContent).toBe(
            'Reset confirmed by service'
        )
    );
});

it('user given a failed stock refresh when showing retained data then sees the old price and source text without executing it', async () => {
    const { window, reply } = render('stock');
    reply({ price: 43, note: '<img src=x onerror="alert(1)">' }, 1, 'NETWORK_TIMEOUT');
    await vi.waitFor(() => expect(window.document.querySelector('output')?.textContent).toBe('43'));
    expect(window.document.querySelector('#status')?.textContent).toContain('Update failed');
    expect(window.document.querySelector('pre')?.textContent).toContain('<img');
    expect(window.document.querySelector('img')).toBeNull();
    window.document.querySelector<HTMLButtonElement>('#refresh')!.click();
    reply({ price: 43 }, 1);
    await vi.waitFor(() =>
        expect(window.document.querySelector('#status')?.textContent).toBe('Stale data')
    );
});
