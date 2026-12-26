import { JSDOM } from 'jsdom';
import { afterEach, expect, it, vi } from 'vitest';

import guestSource from '@/components/miniapps/guest.js?raw';

const windows: JSDOM[] = [];
afterEach(() => windows.splice(0).forEach((dom) => dom.window.close()));

it('user given a multi-surface app when opening another registered surface then hands off explicit parameters and receives an immutable receipt', async () => {
    const { window, requests, reply } = guest();
    const parameters = { principal: 42 };
    const result = window.touchai.surface.open({
        entryId: 'planner',
        mode: 'desktop_widget',
        arguments: parameters,
        fixedBindings: { currency: 'CNY' },
    });
    parameters.principal = 99;
    const request = requests[requests.length - 1]!;
    expect(request).toMatchObject({
        method: 'surface.open',
        params: {
            entryId: 'planner',
            mode: 'desktop_widget',
            arguments: { principal: 42 },
            fixedBindings: { currency: 'CNY' },
        },
    });
    expect(request.params).not.toHaveProperty('appId');
    reply(request.id, { opened: true, mode: 'desktop_widget' });
    await expect(result).resolves.toEqual({ opened: true, mode: 'desktop_widget' });
    expect(Object.isFrozen(await result)).toBe(true);
});

it('user given a pending surface review when aborting then cancels only that request and rejects an already aborted open before sending', async () => {
    const { window, requests, reply } = guest();
    const controller = new window.AbortController();
    const options = { entryId: 'planner', mode: 'conversation_app' };
    const rejected = expect(
        window.touchai.surface.open(options, { signal: controller.signal })
    ).rejects.toThrow('SURFACE_CANCELLED');
    const original = requests[requests.length - 1]!;
    controller.abort();
    await rejected;
    const cancel = requests.find((request) => request.method === 'surface.cancel')!;
    expect(cancel).toMatchObject({ params: { requestId: original.id } });
    reply(cancel.id, { cancelled: true });
    await expect(
        window.touchai.surface.open(options, { signal: controller.signal })
    ).rejects.toThrow('SURFACE_CANCELLED');
    expect(requests.filter((request) => request.method === 'surface.open')).toHaveLength(1);
});

function guest() {
    const requests: Record<string, unknown>[] = [];
    const parent = { postMessage: (value: Record<string, unknown>) => requests.push(value) };
    const configuration = JSON.stringify({
        nonce: 'native-test',
        parameters: {},
        bindTheme: false,
        aliases: {},
        theme: {},
        rpc: true,
    });
    const dom = new JSDOM(
        `<script data-miniapp-bootstrap='${configuration}'>${guestSource}</script>`,
        {
            runScripts: 'dangerously',
            pretendToBeVisual: true,
            beforeParse(window) {
                Object.defineProperty(window, 'parent', { value: parent });
            },
        }
    );
    windows.push(dom);
    const reply = (
        id: unknown,
        value: unknown,
        source: unknown = parent,
        nonce = 'native-test',
        ok = true
    ) => {
        const event = new dom.window.MessageEvent('message', {
            data: {
                channel: 'touchai-miniapp',
                nonce,
                type: 'response',
                id,
                ok,
                ...(ok ? { value } : { code: value }),
            },
        });
        Object.defineProperty(event, 'source', { value: source });
        dom.window.dispatchEvent(event);
    };
    const changed = (generation: number, source: unknown = parent, nonce = 'native-test') => {
        const event = new dom.window.MessageEvent('message', {
            data: {
                channel: 'touchai-miniapp',
                nonce,
                type: 'configuration-changed',
                schemaDigest: `sha256:${'a'.repeat(64)}`,
                generation,
            },
        });
        Object.defineProperty(event, 'source', { value: source });
        dom.window.dispatchEvent(event);
    };
    return { window: dom.window, requests, reply, changed };
}

it('user given a configured extension when settings change then receives immutable replacements once without losing input or accepting forged events', async () => {
    const { window, requests, reply, changed } = guest();
    const input = window.document.createElement('input');
    window.document.body.append(input);
    input.value = 'unsaved input';
    const values: unknown[] = [];
    const subscribing = window.touchai.configuration.subscribe((value: unknown) =>
        values.push(value)
    );
    const snapshot = (generation: number, currency: string) => ({
        schemaDigest: `sha256:${'a'.repeat(64)}`,
        generation,
        value: { currency },
    });
    expect(requests[requests.length - 1]).toMatchObject({
        method: 'configuration.read',
        params: {},
    });
    reply(requests[requests.length - 1]!.id, snapshot(0, 'CNY'));
    const unsubscribe = await subscribing;
    expect(values).toEqual([snapshot(0, 'CNY')]);
    expect(Object.isFrozen(values[0])).toBe(true);
    changed(1, {});
    changed(1, undefined, 'old-document');
    changed(0);
    expect(requests.filter((item) => item.method === 'configuration.read')).toHaveLength(1);
    changed(1);
    changed(1);
    await vi.waitFor(() =>
        expect(requests.filter((item) => item.method === 'configuration.read')).toHaveLength(2)
    );
    reply(requests[requests.length - 1]!.id, snapshot(1, 'USD'));
    await vi.waitFor(() => expect(values).toHaveLength(2));
    expect(values[1]).toEqual(snapshot(1, 'USD'));
    expect(input.value).toBe('unsaved input');
    unsubscribe();
    changed(2);
    expect(requests.filter((item) => item.method === 'configuration.read')).toHaveLength(2);
    window.dispatchEvent(new window.Event('pagehide'));
    await expect(window.touchai.configuration.subscribe(() => {})).rejects.toThrow(
        'INSTANCE_CLOSED'
    );
    expect(window.touchai.configuration.save).toBeUndefined();
});

it('user given an attached application when reading state then receives only its matching host response', async () => {
    const { window, requests, reply } = guest();
    const promise = window.touchai.storage.read();
    const request = requests.find((item) => item.channel === 'touchai-miniapp')!;
    expect(request).toMatchObject({
        type: 'request',
        method: 'storage.read',
        params: { scope: 'instance' },
    });
    reply(request.id, { unexpected: true }, {});
    reply(request.id, { unexpected: true }, undefined, 'old');
    reply(request.id, { generation: 2, value: { count: 3 } });
    await expect(promise).resolves.toEqual({ generation: 2, value: { count: 3 } });
});

it('user given an older revision while configuration initializes when another schema changes then completes initialization without chasing that revision', async () => {
    const { window, requests, reply, changed } = guest();
    const values: unknown[] = [];
    const ready = window.touchai.configuration.subscribe((value: unknown) => values.push(value));
    changed(2);
    reply(requests[requests.length - 1]!.id, {
        schemaDigest: `sha256:${'b'.repeat(64)}`,
        generation: 0,
        value: { currency: 'EUR' },
    });
    await vi.waitFor(() => expect(values).toHaveLength(1));
    expect(requests.filter((item) => item.method === 'configuration.read')).toHaveLength(1);
    (await ready)();
});

it('user given a configuration callback when adding another subscriber then receives the current and subsequent values exactly once', async () => {
    const { window, requests, reply, changed } = guest();
    const first: unknown[] = [];
    const second: unknown[] = [];
    let nested: Promise<() => void> | undefined;
    const ready = window.touchai.configuration.subscribe((value: unknown) => {
        first.push(value);
        nested ??= window.touchai.configuration.subscribe((next: unknown) => second.push(next));
    });
    const snapshot = {
        schemaDigest: `sha256:${'a'.repeat(64)}`,
        generation: 0,
        value: { count: 1 },
    };
    reply(requests[requests.length - 1]!.id, snapshot);
    await ready;
    await nested;
    expect(second).toEqual([snapshot]);
    changed(1);
    const updated = { ...snapshot, generation: 1, value: { count: 2 } };
    reply(requests[requests.length - 1]!.id, updated);
    await vi.waitFor(() => expect(second).toEqual([snapshot, updated]));
    expect(first).toEqual(second);
});

it('user given bounded configuration subscriptions when authority is denied then initialization rejects and releases every listener', async () => {
    const { window, requests, reply } = guest();
    const values: unknown[] = [];
    const subscriptions = Array.from({ length: 32 }, () =>
        window.touchai.configuration.subscribe((value: unknown) => values.push(value))
    );
    const denied = subscriptions.map((subscription) =>
        expect(subscription).rejects.toThrow('PERMISSION_DENIED')
    );
    await expect(window.touchai.configuration.subscribe(() => {})).rejects.toThrow('MINIAPP_BUSY');
    expect(requests.filter((item) => item.method === 'configuration.read')).toHaveLength(1);
    reply(
        [...requests].reverse().find((item) => item.method === 'configuration.read')!.id,
        'PERMISSION_DENIED',
        undefined,
        'native-test',
        false
    );
    await Promise.all(denied);
    const retry = window.touchai.configuration.subscribe((value: unknown) => values.push(value));
    const snapshot = {
        schemaDigest: `sha256:${'a'.repeat(64)}`,
        generation: 1,
        value: { currency: 'USD' },
    };
    reply(
        [...requests].reverse().find((item) => item.method === 'configuration.read')!.id,
        snapshot
    );
    (await retry)();
    expect(values).toEqual([snapshot]);
});

it('user given a pending configuration update when closing the document then no late callback can change the closed view', async () => {
    const { window, requests, reply, changed } = guest();
    const values: unknown[] = [];
    const ready = window.touchai.configuration.subscribe((value: unknown) => values.push(value));
    const snapshot = { schemaDigest: `sha256:${'a'.repeat(64)}`, generation: 0, value: {} };
    reply(requests[requests.length - 1]!.id, snapshot);
    await ready;
    changed(1);
    const requestId = requests[requests.length - 1]!.id;
    window.dispatchEvent(new window.Event('pagehide'));
    reply(requestId, { ...snapshot, generation: 1 });
    await Promise.resolve();
    expect(values).toEqual([snapshot]);
    await expect(window.touchai.configuration.read()).rejects.toThrow('INSTANCE_CLOSED');
});

it('user given a monitored application when reading then receives its retained measurement without a control API or caller-selected identity', async () => {
    const { window, requests, reply } = guest();
    const response = window.touchai.monitor.read();
    const request = requests[requests.length - 1]!;
    expect(request).toMatchObject({ method: 'monitor.read', params: {} });
    expect(window.touchai.monitor.enable).toBeUndefined();
    const reading = {
        enabled: true,
        lastSuccess: { data: { price: 43 }, fetchedAt: 1000, sourceDate: null },
        lastError: 'NETWORK_TIMEOUT',
    };
    reply(request.id, reading);
    await expect(response).resolves.toEqual(reading);
    expect(Object.isFrozen((await response).lastSuccess.data)).toBe(true);
});

it('user given an AI application when requesting help then sends only the prompt and receives final text', async () => {
    const { window, requests, reply } = guest();
    const result = window.touchai.ai.request({ prompt: 'Explain this formula' });
    const request = requests[requests.length - 1]!;
    expect(request).toMatchObject({
        method: 'ai.request',
        params: { prompt: 'Explain this formula' },
    });
    reply(request.id, { text: 'A bounded final answer' });
    await expect(result).resolves.toEqual({ text: 'A bounded final answer' });
});

it('user given a pending AI request when cancelling then rejects locally and cancels only that native request', async () => {
    const { window, requests, reply } = guest();
    const controller = new window.AbortController();
    const rejected = expect(
        window.touchai.ai.request({ prompt: 'Explain this formula' }, { signal: controller.signal })
    ).rejects.toThrow('AI_CANCELLED');
    const original = requests[requests.length - 1]!;
    controller.abort();
    await rejected;
    const cancel = requests.find((item) => item.method === 'ai.cancel')!;
    expect(cancel).toMatchObject({ method: 'ai.cancel', params: { requestId: original.id } });
    reply(cancel.id, { cancelled: true });
    reply(original.id, { text: 'late answer' });
    await expect(
        window.touchai.ai.request({ prompt: 'never sent' }, { signal: controller.signal })
    ).rejects.toThrow('AI_CANCELLED');
});

it('user given state edits when writing then sends an explicit generation and never an app identity', async () => {
    const { window, requests, reply } = guest();
    const value = { count: 7 };
    const promise = window.touchai.storage.write(value, { expectedGeneration: 2, scope: 'app' });
    const request = requests.find((item) => item.channel === 'touchai-miniapp')!;
    value.count = 99;
    expect(request).toMatchObject({
        method: 'storage.write',
        params: { scope: 'app', expectedGeneration: 2, value: { count: 7 } },
    });
    expect(request).not.toHaveProperty('appId');
    reply(request.id, { generation: 3, value: { count: 7 } });
    await expect(promise).resolves.toMatchObject({ generation: 3 });
});

it('user given an attached app when requesting an external API then uses scoped host messaging and receives source metadata', async () => {
    const { window, requests, reply } = guest();
    const promise = window.touchai.network.request({ url: 'https://api.example.com/quote' });
    const request = requests.find((item) => item.channel === 'touchai-miniapp')!;
    expect(request).toMatchObject({
        method: 'network.request',
        params: { url: 'https://api.example.com/quote' },
    });
    expect(request).not.toHaveProperty('appId');
    reply(request.id, {
        status: 200,
        body: '{"price":42}',
        contentType: 'application/json',
        fetchedAt: 12345,
        sourceDate: null,
    });
    await expect(promise).resolves.toMatchObject({ status: 200, fetchedAt: 12345 });
});

it('user given a pending operation when the view closes then it rejects and cannot send more work', async () => {
    const { window } = guest();
    const promise = window.touchai.storage.read();
    const rejected = expect(promise).rejects.toThrow('INSTANCE_CLOSED');
    window.dispatchEvent(new window.Event('pagehide'));
    await rejected;
    await expect(window.touchai.storage.read()).rejects.toThrow('INSTANCE_CLOSED');
});

it('user given a granted application when sending a notification then uses the authenticated host and receives queue acceptance', async () => {
    const { window, requests, reply } = guest();
    const promise = window.touchai.notifications.send({ body: 'Refresh completed' });
    const request = requests.find((item) => item.channel === 'touchai-miniapp')!;
    expect(request).toMatchObject({
        method: 'notifications.send',
        params: { body: 'Refresh completed' },
    });
    expect(request).not.toHaveProperty('appId');
    reply(request.id, { queued: true });
    await expect(promise).resolves.toEqual({ queued: true });
});

it('user given excessive storage data when writing then the guest fails before sending it', async () => {
    const { window, requests } = guest();
    await expect(
        window.touchai.storage.write('x'.repeat(262144), { expectedGeneration: 0 })
    ).rejects.toThrow('INVALID_PARAMS');
    expect(requests.filter((item) => item.channel === 'touchai-miniapp')).toHaveLength(0);
});

it('user given a file tool when selecting reading and exporting then uses opaque handles and never supplies a native path', async () => {
    const { window, requests, reply } = guest();
    const selected = window.touchai.files.select();
    let request = requests[requests.length - 1]!;
    expect(request).toMatchObject({ method: 'files.select', params: {} });
    reply(request.id, [{ handle: 'selected-file', name: 'report.csv', size: 3 }]);
    await expect(selected).resolves.toEqual([
        { handle: 'selected-file', name: 'report.csv', size: 3 },
    ]);
    const read = window.touchai.files.read({ handle: 'selected-file', offset: 0, limit: 3 });
    request = requests[requests.length - 1]!;
    expect(request).toMatchObject({
        method: 'files.read',
        params: { handle: 'selected-file', offset: 0, limit: 3 },
    });
    reply(request.id, { data: 'YWJj', size: 3, nextOffset: null });
    await expect(read).resolves.toEqual({ data: 'YWJj', size: 3, nextOffset: null });
    const exported = window.touchai.files.export({
        name: 'report.txt',
        data: 'abc',
        encoding: 'utf8',
    });
    request = requests[requests.length - 1]!;
    expect(request).toMatchObject({
        method: 'files.export',
        params: { name: 'report.txt', data: 'abc', encoding: 'utf8' },
    });
    reply(request.id, null);
    await expect(exported).resolves.toBeNull();
    const released = window.touchai.files.release({ handle: 'selected-file' });
    request = requests[requests.length - 1]!;
    reply(request.id, { released: true });
    await expect(released).resolves.toEqual({ released: true });
});

it('user given an unfinished file picker when closing the document then cannot receive or request further file access', async () => {
    const { window } = guest();
    const rejected = expect(window.touchai.files.select()).rejects.toThrow('INSTANCE_CLOSED');
    window.dispatchEvent(new window.Event('pagehide'));
    await rejected;
    await expect(
        window.touchai.files.export({ name: 'result.txt', data: '', encoding: 'utf8' })
    ).rejects.toThrow('INSTANCE_CLOSED');
});

it('user given a conversation app when publishing a result then sends a retry identity and text without choosing a conversation', async () => {
    const { window, requests, reply } = guest();
    const submissionId = '83757ac7-3635-4223-afda-dc8b5b4ea802';
    const promise = window.touchai.conversation.publish({
        submissionId,
        text: 'Monthly payment: 42 CNY',
    });
    const request = requests[requests.length - 1]!;
    expect(request).toMatchObject({
        method: 'conversation.publish',
        params: { submissionId, text: 'Monthly payment: 42 CNY' },
    });
    expect(request).not.toHaveProperty('conversationId');
    reply(request.id, { saved: true, submissionId, partId: 42 });
    await expect(promise).resolves.toEqual({ saved: true, submissionId, partId: 42 });
});

it('user given an independent app window when the native host changes theme then retains input state and ignores stale documents', () => {
    let native: EventTarget;
    const configuration = JSON.stringify({
        nonce: 'native-theme',
        parameters: {},
        bindTheme: true,
        aliases: { '--touchai-color-text': '--touchai-color-text-primary' },
        theme: { '--touchai-color-text-primary': '#111111' },
        rpc: true,
    });
    const dom = new JSDOM(
        `<script data-miniapp-bootstrap='${configuration}'>${guestSource}</script><input value="12">`,
        {
            runScripts: 'dangerously',
            pretendToBeVisual: true,
            beforeParse(window) {
                native = new window.EventTarget();
                Object.defineProperty(window, 'chrome', { value: { webview: native } });
            },
        }
    );
    windows.push(dom);
    const root = dom.window.document.documentElement;
    const input = dom.window.document.querySelector('input')!;
    input.value = '42';
    const update = (nonce: string, value: string) =>
        native.dispatchEvent(
            new dom.window.MessageEvent('message', {
                data: {
                    channel: 'touchai-visual-reply',
                    nonce,
                    type: 'theme',
                    value: { '--touchai-color-text-primary': value },
                },
            })
        );
    update('native-theme', '#abcdef');
    expect(root.style.getPropertyValue('--touchai-color-text')).toBe('#abcdef');
    expect(input.value).toBe('42');
    update('previous-window', '#000000');
    expect(root.style.getPropertyValue('--touchai-color-text')).toBe('#abcdef');
    dom.window.dispatchEvent(new dom.window.Event('pagehide'));
    update('native-theme', '#999999');
    expect(root.style.getPropertyValue('--touchai-color-text')).toBe('');
});
