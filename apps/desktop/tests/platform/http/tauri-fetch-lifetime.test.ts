import { getTauriInvokeCalls, interceptTauriInvoke, mockTauriCommand } from '@tests/utils/tauri';
import { beforeEach, describe, expect, it } from 'vitest';

import { createTauriFetch } from '@/platform/http';

describe('given HTTP responses share a task cancellation signal', () => {
    let nextId: number;
    let requests: number[];
    let bodies: number[];
    let reads: Map<number, number>;

    beforeEach(() => {
        nextId = 1;
        requests = [];
        bodies = [];
        reads = new Map();
        mockTauriCommand('plugin:http|fetch', () => {
            const rid = nextId++;
            requests.push(rid);
            return rid;
        });
        mockTauriCommand('plugin:http|fetch_send', () => {
            const rid = nextId++;
            bodies.push(rid);
            return {
                status: 200,
                statusText: 'OK',
                url: 'https://fixture.invalid/search',
                headers: [['content-type', 'text/plain']],
                rid,
            };
        });
        mockTauriCommand('plugin:http|fetch_read_body', (args) => {
            const { rid } = args as { rid: number };
            const count = reads.get(rid) ?? 0;
            reads.set(rid, count + 1);
            return count === 0 ? new Uint8Array([111, 107, 0]).buffer : new Uint8Array([1]).buffer;
        });
        mockTauriCommand('plugin:http|fetch_cancel', undefined);
        mockTauriCommand('plugin:http|fetch_cancel_body', undefined);
    });

    it('user finishes several responses then cancels the task without cancelling completed native work', async () => {
        const task = new AbortController();
        const fetch = createTauriFetch();
        for (let index = 0; index < 20; index++) {
            const response = await fetch('https://fixture.invalid/search', { signal: task.signal });
            expect(await response.text()).toBe('ok');
        }

        task.abort();

        expect(getTauriInvokeCalls('plugin:http|fetch_cancel')).toEqual([]);
        expect(getTauriInvokeCalls('plugin:http|fetch_cancel_body')).toEqual([]);
    });

    it('user discards a response then cancels the task without cancelling the released body again', async () => {
        const task = new AbortController();
        const response = await createTauriFetch()('https://fixture.invalid/search', {
            signal: task.signal,
        });
        await response.body!.cancel('discarded');

        task.abort();

        expect(getTauriInvokeCalls('plugin:http|fetch_cancel')).toEqual([]);
        expect(
            getTauriInvokeCalls('plugin:http|fetch_cancel_body').map((call) => call.payload)
        ).toEqual([{ rid: bodies[0] }]);
    });

    it('user sees a request failure then cancels the task without cancelling that failed request again', async () => {
        mockTauriCommand('plugin:http|fetch_send', () =>
            Promise.reject(new Error('connection failed'))
        );
        const task = new AbortController();
        await expect(
            createTauriFetch()('https://fixture.invalid/search', {
                signal: task.signal,
            })
        ).rejects.toThrow('connection failed');

        task.abort();

        expect(getTauriInvokeCalls('plugin:http|fetch_cancel')).toEqual([]);
    });

    it('user cancels a task with a completed response and an active body then only the active native work is cancelled', async () => {
        const task = new AbortController();
        const fetch = createTauriFetch();
        const completed = await fetch('https://fixture.invalid/search', { signal: task.signal });
        expect(await completed.text()).toBe('ok');
        mockTauriCommand('plugin:http|fetch_read_body', () => new Promise<ArrayBuffer>(() => {}));
        const active = await fetch('https://fixture.invalid/search', { signal: task.signal });
        const reading = active.text();
        const cancelled = expect(reading).rejects.toBe('Request cancelled');

        task.abort();
        await cancelled;

        expect(getTauriInvokeCalls('plugin:http|fetch_cancel').map((call) => call.payload)).toEqual(
            [{ rid: requests[1] }]
        );
        expect(
            getTauriInvokeCalls('plugin:http|fetch_cancel_body').map((call) => call.payload)
        ).toEqual([{ rid: bodies[1] }]);
    });

    it('user cancels while waiting for response headers then the active native request is interrupted', async () => {
        let rejectRequest: (error: Error) => void = () => {};
        let markStarted: () => void = () => {};
        const started = new Promise<void>((resolve) => {
            markStarted = resolve;
        });
        mockTauriCommand(
            'plugin:http|fetch_send',
            () =>
                new Promise((_resolve, reject) => {
                    rejectRequest = reject;
                    markStarted();
                })
        );
        mockTauriCommand('plugin:http|fetch_cancel', () => {
            rejectRequest(new Error('native request cancelled'));
        });
        const task = new AbortController();
        const pending = createTauriFetch()('https://fixture.invalid/search', {
            signal: task.signal,
        });
        const cancelled = expect(pending).rejects.toThrow('native request cancelled');

        await started;
        task.abort();
        await cancelled;

        expect(getTauriInvokeCalls('plugin:http|fetch_cancel').map((call) => call.payload)).toEqual(
            [{ rid: requests[0] }]
        );
    });

    it('user sees a body read failure then cancelling the task does not cancel that failed response again', async () => {
        mockTauriCommand('plugin:http|fetch_read_body', () =>
            Promise.reject(new Error('read failed'))
        );
        const task = new AbortController();
        const response = await createTauriFetch()('https://fixture.invalid/search', {
            signal: task.signal,
        });
        await expect(response.text()).rejects.toThrow('read failed');
        const bodyCancellations = getTauriInvokeCalls('plugin:http|fetch_cancel_body');

        task.abort();

        expect(getTauriInvokeCalls('plugin:http|fetch_cancel')).toEqual([]);
        expect(getTauriInvokeCalls('plugin:http|fetch_cancel_body')).toEqual(bodyCancellations);
    });

    it('user cancels as response headers arrive then the late response is discarded and its native body is released', async () => {
        let releaseHeaders!: () => void;
        let markStarted!: () => void;
        const started = new Promise<void>((resolve) => {
            markStarted = resolve;
        });
        mockTauriCommand(
            'plugin:http|fetch_send',
            () =>
                new Promise((resolve) => {
                    releaseHeaders = () =>
                        resolve({
                            status: 200,
                            statusText: 'OK',
                            url: 'https://fixture.invalid/search',
                            headers: [],
                            rid: 2,
                        });
                    markStarted();
                })
        );
        const task = new AbortController();
        const pending = createTauriFetch()('https://fixture.invalid/search', {
            signal: task.signal,
        });
        const outcome = pending.catch((error: unknown) => error);

        await started;
        task.abort(new DOMException('cancelled at headers', 'AbortError'));
        releaseHeaders();

        expect(await outcome).toBe(task.signal.reason);
        expect(
            getTauriInvokeCalls('plugin:http|fetch_cancel_body').map((call) => call.payload)
        ).toEqual([{ rid: 2 }]);
        mockTauriCommand('plugin:http|fetch_send', () => ({
            status: 200,
            statusText: 'OK',
            url: 'data:text/plain,ok',
            headers: [],
            rid: 3,
        }));
        expect(await (await createTauriFetch()('data:text/plain,ok')).text()).toBe('ok');
    });

    it('user receives an empty response then its native body is released before the task ends', async () => {
        mockTauriCommand('plugin:http|fetch_send', () => ({
            status: 204,
            statusText: 'No Content',
            url: 'https://fixture.invalid/search',
            headers: [],
            rid: 2,
        }));
        const task = new AbortController();
        const response = await createTauriFetch()('https://fixture.invalid/search', {
            signal: task.signal,
        });
        expect(response.status).toBe(204);
        expect(response.body).toBeNull();
        expect(
            getTauriInvokeCalls('plugin:http|fetch_cancel_body').map((call) => call.payload)
        ).toEqual([{ rid: 2 }]);

        task.abort();

        expect(getTauriInvokeCalls('plugin:http|fetch_cancel')).toEqual([]);
        expect(
            getTauriInvokeCalls('plugin:http|fetch_cancel_body').map((call) => call.payload)
        ).toEqual([{ rid: 2 }]);
    });

    it('user sends a Unicode search request then its bytes and request options reach the native boundary intact', async () => {
        const text = JSON.stringify({ query: '工具性能 café' });
        let requestBytes: number[] | undefined;
        let requestConfig: Record<string, unknown> | undefined;
        interceptTauriInvoke((call, next, options) => {
            if (call.cmd === 'plugin:http|fetch') {
                requestBytes = Array.from(call.payload as Uint8Array);
                const headers = options?.headers as Record<string, string>;
                const config = headers['client-config'];
                expect(config).toBeTypeOf('string');
                requestConfig = JSON.parse(decodeURIComponent(config!));
            }
            return next();
        });

        const response = await createTauriFetch()('https://fixture.invalid/search?q=caf%C3%A9', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-test-header': 'café' },
            body: text,
        });

        expect(await response.text()).toBe('ok');
        expect(requestBytes).toEqual(Array.from(new TextEncoder().encode(text)));
        expect(requestConfig).toMatchObject({
            method: 'POST',
            url: 'https://fixture.invalid/search?q=caf%C3%A9',
        });
        const headers = new Headers(requestConfig?.headers as [string, string][]);
        expect(headers.get('content-type')).toBe('application/json');
        expect(headers.get('x-test-header')).toBe('café');
    });
});
