import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type {
    MiniappLaunchReview,
    MiniappLaunchSelection,
} from '@/app/workflows/miniapps/launcher';
import { startMiniappSurfaceHost } from '@/app/workflows/miniapps/surfaceHost';
import { AppEvent, eventService } from '@/app/workflows/windows/events';

import { installationFixture, revision } from '../../../fixtures/miniapps/fixtures';
import { miniappDatabase } from '../../../utils/miniappDatabase';
import {
    getLastTauriInvokeCall,
    getTauriInvokeCalls,
    mockTauriCommand,
} from '../../../utils/tauri';

let database: ReturnType<typeof miniappDatabase>;
let stop: (() => void) | undefined;
let job: ReturnType<typeof fixture>;
const errors: unknown[] = [];
function fixture() {
    return {
        id: '83757ac7-3635-4223-afda-dc8b5b4ea802',
        target: {
            appId: installationFixture().record.appId,
            revisionId: revision,
            entryId: 'planner',
            mode: 'conversation_app',
        },
        request: {
            entryId: 'planner',
            mode: 'conversation_app',
            arguments: { principal: 1200 },
            fixedBindings: { currency: 'CNY' },
        },
    };
}
function reference() {
    return {
        formatVersion: 1,
        ...job.target,
        instanceId: '5592a01f-f31a-4f40-8b1b-54fd0c28aa27',
        invocationId: job.id,
        conversationId: 'selected-conversation',
        checkpointId: '146dbb28-ccde-4bf7-ac7f-a889fb176073',
        title: 'Loan planner',
        parameters: { principal: 1200, termMonths: 12, currency: 'CNY' },
        fixedBindings: { currency: 'CNY' },
        schemaVersion: 1,
    };
}
beforeEach(() => {
    job = fixture();
    errors.length = 0;
    database = miniappDatabase();
    database.exec(
        "INSERT INTO sessions(id,session_id,title,model) VALUES(1,'selected-conversation','Selected','test'),(2,'other-conversation','Other','test')"
    );
    let claimed = false;
    mockTauriCommand('miniapp_claim_surface', () => {
        if (claimed) return null;
        claimed = true;
        return job;
    });
    const app = installationFixture();
    mockTauriCommand('miniapp_read_catalog', {
        apps: [
            {
                ...app,
                record: {
                    ...app.record,
                    enabled: true,
                    grants: { revision, permissions: ['storage:instance'] },
                },
            },
        ],
        diagnostics: [],
        truncated: false,
    });
    mockTauriCommand('miniapp_surface_active', true);
    mockTauriCommand('miniapp_complete_surface', null);
    mockTauriCommand('show_search_window', null);
    mockTauriCommand('miniapp_launch_surface', () => ({
        kind: 'conversation',
        reference: reference(),
    }));
});
afterEach(async () => {
    stop?.();
    stop = undefined;
    await flushPromises();
    database.close();
});
const onError = (error: unknown) => {
    errors.push(error);
};

it('user given the host closing while a request is being claimed when native returns the claim then releases it immediately without opening', async () => {
    let release: ((value: ReturnType<typeof fixture>) => void) | undefined;
    mockTauriCommand(
        'miniapp_claim_surface',
        () =>
            new Promise((resolve) => {
                release = resolve;
            })
    );
    stop = await startMiniappSurfaceHost(
        async () => null,
        () => ({}),
        onError
    );
    await vi.waitFor(() => expect(release).toBeDefined());
    stop();
    release!(job);
    await vi.waitFor(() =>
        expect(getLastTauriInvokeCall('miniapp_complete_surface')?.payload).toEqual({
            id: job.id,
            result: { kind: 'cancelled' },
        })
    );
    expect(getTauriInvokeCalls('miniapp_launch_surface')).toEqual([]);
});

it('user given a conversation handoff when choosing its destination then history is committed before acknowledging success', async () => {
    let displayed: MiniappLaunchReview | undefined;
    stop = await startMiniappSurfaceHost(
        async (request) => {
            displayed = request;
            return { ...request.initialSelection, conversationId: 1 };
        },
        () => ({}),
        onError
    );
    await vi.waitFor(() =>
        expect(getLastTauriInvokeCall('miniapp_complete_surface')?.payload).toMatchObject({
            id: job.id,
            result: { kind: 'conversation' },
        })
    );
    expect(displayed?.initialSelection).toEqual({
        arguments: { principal: 1200 },
        fixedBindings: { currency: 'CNY' },
    });
    expect(displayed?.invocation.conversationId).toBeUndefined();
    expect(getLastTauriInvokeCall('miniapp_launch_surface')?.payload).toMatchObject({
        selection: {
            sessionId: 1,
            arguments: { principal: 1200 },
            fixedBindings: { currency: 'CNY' },
        },
    });
    const rows = database
        .prepare(
            "SELECT m.session_id,p.data FROM message_parts p JOIN messages m ON m.id=p.message_id WHERE p.type='miniapp'"
        )
        .all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.session_id).toBe(1);
    expect(JSON.parse(String(rows[0]?.data))).toEqual(reference());
    await eventService.emit(AppEvent.MINIAPP_SURFACE_REQUESTED, null);
    await flushPromises();
    expect(
        database.prepare("SELECT count(*) AS n FROM message_parts WHERE type='miniapp'").get()?.n
    ).toBe(1);
    expect(errors).toEqual([]);
});

it('user given a tool handoff when native opens it then no conversation or extra review is created', async () => {
    job.target.mode = job.request.mode = 'standalone_tool';
    mockTauriCommand('miniapp_launch_surface', { kind: 'window' });
    stop = await startMiniappSurfaceHost(
        async () => {
            throw new Error('Tool handoff does not need conversation review');
        },
        () => ({}),
        onError
    );
    await vi.waitFor(() =>
        expect(getLastTauriInvokeCall('miniapp_launch_surface')?.payload).toMatchObject({
            id: job.id,
            selection: null,
        })
    );
    await flushPromises();
    expect(getTauriInvokeCalls('show_search_window')).toEqual([]);
    expect(database.prepare('SELECT count(*) AS n FROM messages').get()?.n).toBe(0);
    expect(errors).toEqual([]);
});

it('user given a conversation handoff when dismissing review then no instance is requested and no history is inserted', async () => {
    stop = await startMiniappSurfaceHost(
        async () => null,
        () => ({}),
        onError
    );
    await vi.waitFor(() =>
        expect(getLastTauriInvokeCall('miniapp_complete_surface')?.payload).toEqual({
            id: job.id,
            result: { kind: 'cancelled' },
        })
    );
    expect(getTauriInvokeCalls('miniapp_launch_surface')).toEqual([]);
    expect(database.prepare('SELECT count(*) AS n FROM messages').get()?.n).toBe(0);
    expect(errors).toEqual([]);
});

it.each(['revoke', 'unmount'] as const)(
    'user given an open review when %s happens then the review aborts and cannot later launch',
    async (action) => {
        let displayed: MiniappLaunchReview | undefined;
        let select: ((value: MiniappLaunchSelection) => void) | undefined;
        stop = await startMiniappSurfaceHost(
            (request) => {
                displayed = request;
                return new Promise((resolve) => {
                    select = resolve;
                    request.signal.addEventListener('abort', () => resolve(null), { once: true });
                });
            },
            () => ({}),
            onError
        );
        await vi.waitFor(() => expect(displayed).toBeDefined());
        if (action === 'unmount') stop();
        else mockTauriCommand('miniapp_surface_active', false);
        await vi.waitFor(() => expect(displayed?.signal.aborted).toBe(true), { timeout: 2000 });
        select?.({
            conversationId: 1,
            arguments: { principal: 1200 },
            fixedBindings: { currency: 'CNY' },
        });
        await flushPromises();
        expect(getTauriInvokeCalls('miniapp_launch_surface')).toEqual([]);
        expect(database.prepare('SELECT count(*) AS n FROM messages').get()?.n).toBe(0);
    }
);

it('user given a mismatched native reference when committing then unrelated history remains untouched and the request fails', async () => {
    mockTauriCommand('miniapp_launch_surface', () => ({
        kind: 'conversation',
        reference: { ...reference(), conversationId: 'other-conversation' },
    }));
    stop = await startMiniappSurfaceHost(
        async (request) => ({ ...request.initialSelection, conversationId: 1 }),
        () => ({}),
        onError
    );
    await vi.waitFor(() =>
        expect(getLastTauriInvokeCall('miniapp_complete_surface')?.payload).toEqual({
            id: job.id,
            result: { kind: 'failed' },
        })
    );
    expect(database.prepare('SELECT count(*) AS n FROM messages').get()?.n).toBe(0);
    expect(errors).toHaveLength(1);
});
