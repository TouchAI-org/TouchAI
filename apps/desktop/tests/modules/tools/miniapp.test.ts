import { afterEach, beforeEach, expect, it } from 'vitest';

import { assembleMiniappAuthoring } from '@/app/composition/miniapps';
import { t, tt } from '@/i18n';
import {
    createBuiltinRegistrations,
    createMiniappTools,
    createToolFormatting,
    createTools,
} from '@/modules/tools';
const executeMiniappAuthoring = assembleMiniappAuthoring();
const miniappTool = createMiniappTools({ execute: executeMiniappAuthoring })[0]!;

import { installationFixture, revision } from '../../fixtures/miniapps/fixtures';
import { miniappDatabase } from '../../utils/miniappDatabase';
import { getLastTauriInvokeCall, getTauriInvokeCalls, mockTauriCommand } from '../../utils/tauri';

let database: ReturnType<typeof miniappDatabase>;
beforeEach(() => {
    database = miniappDatabase();
});
afterEach(() => database.close());
it('user given an installed conversation entry when the Agent opens it then persists the fixed inputs in the trusted current conversation', async () => {
    database.exec(
        "INSERT INTO sessions(id,session_id,title,model) VALUES(1,'current-session','Current','test')"
    );
    const fixture = installationFixture();
    mockTauriCommand('miniapp_read_catalog', {
        apps: [
            {
                ...fixture,
                record: {
                    ...fixture.record,
                    enabled: true,
                    grants: { revision, permissions: ['storage:instance'] },
                },
            },
        ],
        diagnostics: [],
        truncated: false,
    });
    const invocationId = '0c1d9734-594b-41f3-9a86-bfc20af7bf6a';
    const reference = {
        formatVersion: 1,
        appId: fixture.record.appId,
        revisionId: revision,
        instanceId: '915d4db7-2065-49fb-9a88-fb197b9d264f',
        entryId: 'planner',
        mode: 'conversation_app',
        invocationId,
        conversationId: 'current-session',
        checkpointId: 'f8e407c2-d158-4165-8aa3-0941abaf346d',
        title: 'Loan planner',
        parameters: { principal: 100, termMonths: 12, currency: 'CNY' },
        fixedBindings: { currency: 'CNY' },
        schemaVersion: 1,
    };
    mockTauriCommand('miniapp_create_conversation', reference);
    const args = {
        operation: 'open',
        appId: fixture.record.appId,
        expectedDigest: revision,
        entryId: 'planner',
        mode: 'conversation_app',
        arguments: { principal: 100 },
        fixedBindings: { currency: 'CNY' },
        invocationId,
    };
    const context = {
        sessionId: 1,
        callId: 'tool-call',
        iteration: 1,
    };
    expect((await miniappTool.execute(args, {}, context)).isError).toBe(false);
    expect(getLastTauriInvokeCall('miniapp_create_conversation')?.payload).toMatchObject({
        sessionId: 1,
        request: { invocationId, fixedBindings: { currency: 'CNY' } },
    });
    expect(
        database.prepare("SELECT count(*) AS n FROM message_parts WHERE type='miniapp'").get()?.n
    ).toBe(1);
    await miniappTool.execute(args, {}, context);
    expect(
        database.prepare("SELECT count(*) AS n FROM message_parts WHERE type='miniapp'").get()?.n
    ).toBe(1);
    await expect(miniappTool.execute({ ...args, sessionId: 2 }, {}, context)).rejects.toThrow();
    expect(getTauriInvokeCalls('miniapp_set_enabled')).toEqual([]);
    database.exec(
        "INSERT INTO built_in_tools (tool_id,display_name,enabled,risk_level) VALUES('miniapp','Miniapp',1,'medium')"
    );
    const registrations = createBuiltinRegistrations([miniappTool]);
    const host = createTools({
        registrations: registrations.registrations,
        formatError: createToolFormatting({
            t: (key, params) => t(key as Parameters<typeof t>[0], params),
            tt,
        }).formatError,
    });
    const result = await (
        await host.snapshot()
    ).execute(
        {
            id: 'full-tool-call',
            name: 'builtin__miniapp',
            arguments: JSON.stringify(args),
        },
        {
            iteration: 1,
            task: {
                taskId: 'miniapp-tool-test',
                attemptToken: 'attempt',
                attemptGeneration: 1,
                signal: new AbortController().signal,
                stop() {},
                historyTarget: { sessionId: 1, messageId: 1 },
                currentModel: {
                    key: 'test',
                    id: 1,
                    provider_id: 1,
                    provider_name: 'Test',
                    model_id: 'test',
                    name: 'Test',
                    supportsImages: false,
                },
                ask: async () => null,
                present() {},
            },
        }
    );
    host.dispose();
    expect(result?.isError).toBe(false);
    expect(JSON.parse(result!.result)).toMatchObject({
        status: 'opened',
        reference: { conversationId: 'current-session' },
    });
    expect(
        database.prepare("SELECT count(*) AS n FROM message_parts WHERE type='miniapp'").get()?.n
    ).toBe(1);
});

it('user given a disabled changed or unapproved app when the Agent opens it then no native launch or grant occurs', async () => {
    const fixture = installationFixture();
    const args = {
        operation: 'open',
        appId: fixture.record.appId,
        expectedDigest: revision,
        entryId: 'planner',
        mode: 'standalone_tool',
        arguments: { principal: 100 },
    };
    mockTauriCommand('miniapp_read_catalog', {
        apps: [fixture],
        diagnostics: [],
        truncated: false,
    });
    await expect(executeMiniappAuthoring(args)).rejects.toThrow('APP_UNAVAILABLE');
    mockTauriCommand('miniapp_read_catalog', {
        apps: [{ ...fixture, record: { ...fixture.record, enabled: true } }],
        diagnostics: [],
        truncated: false,
    });
    await expect(
        executeMiniappAuthoring({ ...args, expectedDigest: `sha256:${'b'.repeat(64)}` })
    ).rejects.toThrow('STALE_RESULT');
    expect(await executeMiniappAuthoring(args)).toEqual({
        status: 'requires-permissions',
        permissions: ['storage:instance'],
    });
    expect(await executeMiniappAuthoring({ ...args, mode: 'conversation_app' })).toEqual({
        status: 'requires-conversation',
    });
    expect(getTauriInvokeCalls('miniapp_open_window')).toEqual([]);
    expect(getTauriInvokeCalls('miniapp_create_conversation')).toEqual([]);
    expect(getTauriInvokeCalls('miniapp_set_enabled')).toEqual([]);
});

it('user given a cancelled Agent request when the catalog arrives then no application is opened', async () => {
    const controller = new AbortController();
    const fixture = installationFixture();
    mockTauriCommand('miniapp_read_catalog', () => {
        controller.abort();
        return {
            apps: [
                {
                    ...fixture,
                    record: {
                        ...fixture.record,
                        enabled: true,
                        grants: { revision, permissions: ['storage:instance'] },
                    },
                },
            ],
            diagnostics: [],
            truncated: false,
        };
    });
    await expect(
        executeMiniappAuthoring(
            {
                operation: 'open',
                appId: fixture.record.appId,
                expectedDigest: revision,
                entryId: 'planner',
                mode: 'standalone_tool',
                arguments: { principal: 100 },
            },
            controller.signal
        )
    ).rejects.toBeDefined();
    expect(getTauriInvokeCalls('miniapp_open_window')).toEqual([]);
});
