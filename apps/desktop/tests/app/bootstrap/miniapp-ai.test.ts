import { mockWindows } from '@tauri-apps/api/mocks';
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { initializeAgentWindow } from '@/app/bootstrap/agent';
import { AppEvent, eventService } from '@/app/workflows/windows/events';
import { t } from '@/i18n';
let host: ReturnType<typeof initializeAgentWindow> | undefined;
async function startHost() {
    mockWindows('main');
    host = initializeAgentWindow();
    await host.ready;
    const unload = () => {
        void host?.dispose();
    };
    window.addEventListener('pagehide', unload, { once: true });
    return () => {
        window.removeEventListener('pagehide', unload);
        void host?.dispose();
    };
}

import { miniappDatabase } from '../../utils/miniappDatabase';
import { getLastTauriInvokeCall, getTauriInvokeCalls, mockTauriCommand } from '../../utils/tauri';

const network = vi.hoisted(() => ({ fetch: vi.fn<typeof fetch>() }));
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: network.fetch }));
let database: ReturnType<typeof miniappDatabase>;
let stop: (() => void) | undefined;
const job = {
    id: '83757ac7-3635-4223-afda-dc8b5b4ea802',
    appName: 'Calculator',
    prompt: 'Explain this formula',
};

beforeEach(() => {
    database = miniappDatabase();
    database.exec(
        "INSERT INTO providers(id,name,driver,api_endpoint,api_key,logo) VALUES(1,'Test provider','openai-compatible','https://example.com/v1','test-key','test'); INSERT INTO models(id,provider_id,name,model_id,is_default) VALUES(1,1,'Test model','test',1)"
    );
    let claimed = false;
    mockTauriCommand('miniapp_claim_ai', () => {
        if (claimed) return null;
        claimed = true;
        return job;
    });
    mockTauriCommand('miniapp_ai_active', true);
    mockTauriCommand('miniapp_approve_ai', undefined);
    mockTauriCommand('miniapp_complete_ai', undefined);
    mockTauriCommand('plugin:dialog|message', false);
    network.fetch.mockReset();
});
afterEach(async () => {
    stop?.();
    stop = undefined;
    await host?.dispose();
    host = undefined;
    await flushPromises();
    database.close();
});

it('user given a claim in flight when the host closes then the late request is cancelled without a review or task', async () => {
    let deliver: ((value: typeof job) => void) | undefined;
    mockTauriCommand(
        'miniapp_claim_ai',
        () => new Promise<typeof job>((resolve) => (deliver = resolve))
    );
    stop = await startHost();
    await vi.waitFor(() => expect(deliver).toBeDefined());
    stop();
    deliver!(job);
    await vi.waitFor(() =>
        expect(getLastTauriInvokeCall('miniapp_complete_ai')?.payload).toEqual({
            id: job.id,
            result: { kind: 'cancelled' },
        })
    );
    expect(getTauriInvokeCalls('plugin:dialog|message')).toEqual([]);
    expect(network.fetch).not.toHaveBeenCalled();
    expect(database.prepare('SELECT count(*) AS n FROM sessions').get()?.n).toBe(0);
});

it('user given a Miniapp AI request when declining review then sends no model request and receives a denial', async () => {
    stop = await startHost();
    await vi.waitFor(() =>
        expect(getLastTauriInvokeCall('miniapp_complete_ai')?.payload).toEqual({
            id: job.id,
            result: { kind: 'denied' },
        })
    );
    expect(getTauriInvokeCalls('miniapp_approve_ai')).toHaveLength(0);
    expect(network.fetch).not.toHaveBeenCalled();
    expect(database.prepare('SELECT count(*) AS n FROM sessions').get()?.n).toBe(0);
    const review = getLastTauriInvokeCall('plugin:dialog|message')?.payload;
    expect(JSON.stringify(review)).toContain(job.prompt);
    expect(JSON.stringify(review)).toContain('Test model');
    expect(JSON.stringify(review)).not.toContain('test-key');
});

it('user given an approved Miniapp prompt when the model answers then gets only final text in a new durable conversation', async () => {
    database.exec(
        "INSERT INTO sessions(id,session_id,title,model) VALUES(1,'unrelated','Other conversation','test'); INSERT INTO messages(id,session_id,role) VALUES(1,1,'user'); INSERT INTO message_parts(message_id,type,content,sort_order) VALUES(1,'text','private history',0)"
    );
    mockTauriCommand('plugin:dialog|message', t('miniapp.ai.approve'));
    network.fetch.mockResolvedValue(
        new Response(
            [
                'data: {"id":"reply","object":"chat.completion.chunk","created":1,"model":"test","choices":[{"index":0,"delta":{"role":"assistant","content":"Answer 42"},"finish_reason":null}]}',
                'data: {"id":"reply","object":"chat.completion.chunk","created":1,"model":"test","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}',
                'data: [DONE]',
                '',
            ].join('\n\n'),
            { headers: { 'content-type': 'text/event-stream' } }
        )
    );
    stop = await startHost();
    await eventService.emit(AppEvent.MINIAPP_AI_REQUESTED, null);
    await vi.waitFor(
        () =>
            expect(getLastTauriInvokeCall('miniapp_complete_ai')?.payload).toEqual({
                id: job.id,
                result: { kind: 'answer', text: 'Answer 42' },
            }),
        { timeout: 5000 }
    );
    expect(database.prepare('SELECT count(*) AS n FROM sessions').get()?.n).toBe(2);
    const request = network.fetch.mock.calls[0]?.[1];
    expect(String(request?.body)).toContain(job.prompt);
    expect(String(request?.body)).not.toContain('private history');
    expect(
        database
            .prepare(
                "SELECT message_parts.content FROM message_parts JOIN messages ON messages.id=message_parts.message_id WHERE messages.role='assistant' AND message_parts.type='text'"
            )
            .all()
    ).toContainEqual(expect.objectContaining({ content: 'Answer 42' }));
    expect(getTauriInvokeCalls('miniapp_approve_ai')).toHaveLength(1);
});

it('user given review still open when native authority is lost then accepting later cannot start a model request', async () => {
    let confirm: (value: string) => void = () => {};
    mockTauriCommand(
        'plugin:dialog|message',
        () =>
            new Promise<string>((resolve) => {
                confirm = resolve;
            })
    );
    stop = await startHost();
    await vi.waitFor(() => expect(getLastTauriInvokeCall('plugin:dialog|message')).toBeDefined());
    mockTauriCommand('miniapp_ai_active', false);
    confirm(t('miniapp.ai.approve'));
    await vi.waitFor(() =>
        expect(getLastTauriInvokeCall('miniapp_complete_ai')?.payload).toEqual({
            id: job.id,
            result: { kind: 'cancelled' },
        })
    );
    expect(network.fetch).not.toHaveBeenCalled();
    expect(database.prepare('SELECT count(*) AS n FROM sessions').get()?.n).toBe(0);
});

it.each(['native authority', 'host disposal', 'page unload'])(
    'user given an AI task still waiting on the provider when %s ends its lifetime then cancels the request and records cancellation',
    async (lifetime) => {
        mockTauriCommand('plugin:dialog|message', t('miniapp.ai.approve'));
        let signal: AbortSignal | null | undefined;
        network.fetch.mockImplementation((_input, options) => {
            signal = options?.signal;
            return new Promise<Response>((_resolve, reject) => {
                signal?.addEventListener(
                    'abort',
                    () => reject(new DOMException('Aborted', 'AbortError')),
                    { once: true }
                );
            });
        });
        stop = await startHost();
        await vi.waitFor(() => expect(signal).toBeDefined(), { timeout: 5000 });
        if (lifetime === 'native authority') mockTauriCommand('miniapp_ai_active', false);
        else if (lifetime === 'host disposal') stop();
        else window.dispatchEvent(new Event('pagehide'));
        await vi.waitFor(
            () =>
                expect(getLastTauriInvokeCall('miniapp_complete_ai')?.payload).toEqual({
                    id: job.id,
                    result: { kind: 'cancelled' },
                }),
            { timeout: 3000 }
        );
        expect(signal?.aborted).toBe(true);
        expect(database.prepare('SELECT status FROM session_turns').all()).toContainEqual(
            expect.objectContaining({ status: 'cancelled' })
        );
    }
);

it('user given a pending AI task when the host unloads before the provider unwind then the turn and attempt are durably cancelled', async () => {
    mockTauriCommand('plugin:dialog|message', t('miniapp.ai.approve'));
    let signal: AbortSignal | null | undefined;
    let finish: (() => void) | undefined;
    network.fetch.mockImplementation((_input, options) => {
        signal = options?.signal;
        return new Promise<Response>((_resolve, reject) => {
            finish = () => reject(new DOMException('Aborted', 'AbortError'));
        });
    });
    stop = await startHost();
    await vi.waitFor(() => expect(signal).toBeDefined(), { timeout: 5000 });
    try {
        window.dispatchEvent(new Event('pagehide'));
        expect(signal?.aborted).toBe(true);
        await vi.waitFor(() => {
            expect(database.prepare('SELECT status FROM session_turns').all()).toEqual([
                { status: 'cancelled' },
            ]);
            expect(database.prepare('SELECT status FROM session_turn_attempts').all()).toEqual([
                { status: 'cancelled' },
            ]);
        });
    } finally {
        finish?.();
        await vi.waitFor(() =>
            expect(getLastTauriInvokeCall('miniapp_complete_ai')?.payload).toEqual({
                id: job.id,
                result: { kind: 'cancelled' },
            })
        );
    }
});
