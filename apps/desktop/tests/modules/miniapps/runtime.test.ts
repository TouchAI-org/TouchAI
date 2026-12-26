import { beforeEach, expect, it, vi } from 'vitest';

import { miniappRuntime } from '@/modules/miniapps/runtime.io';

import { installationFixture, revision } from '../../fixtures/miniapps/fixtures';
import { interceptTauriInvoke, type TauriInvokeCall } from '../../utils/tauri';

const mockInvoke =
    vi.fn<(command: string, payload?: TauriInvokeCall['payload']) => Promise<unknown>>();
beforeEach(() => {
    interceptTauriInvoke(({ cmd, payload }, next) =>
        cmd.startsWith('miniapp_')
            ? payload === undefined
                ? mockInvoke(cmd)
                : mockInvoke(cmd, payload)
            : next()
    );
});
beforeEach(() => mockInvoke.mockReset());

const nonce = '5559cdf2-60de-4643-8da6-b80d2e84f2ed';
function view() {
    return {
        nonce,
        url: `https://miniapp-${nonce}.invalid/tool.html`,
        instance: {
            formatVersion: 1,
            generation: 1,
            instanceId: '5592a01f-f31a-4f40-8b1b-54fd0c28aa27',
            appId: installationFixture().record.appId,
            revisionId: revision,
            entryId: 'planner',
            mode: 'standalone_tool',
            parameters: { principal: 100, currency: 'CNY', termMonths: 12 },
            fixedBindings: {},
            conversationId: null,
            invocationId: null,
            schemaVersion: 1,
            restore: false,
        },
    };
}
it('user given a native attachment when opening then receives the declared instance and verified URL', async () => {
    mockInvoke.mockResolvedValue(view());
    const result = await miniappRuntime.attach(
        installationFixture(),
        'planner',
        'standalone_tool',
        { principal: 100 },
        {},
        {}
    );
    expect(result.instance.parameters).toEqual({ principal: 100, currency: 'CNY', termMonths: 12 });
    expect(Object.isFrozen(result.instance.parameters)).toBe(true);
});
it('user given a mismatched native origin or parameters when opening then rejects the attachment', async () => {
    for (const result of [
        { ...view(), url: 'https://example.com/tool.html' },
        { ...view(), instance: { ...view().instance, parameters: { principal: 1 } } },
    ]) {
        mockInvoke.mockResolvedValue(result);
        await expect(
            miniappRuntime.attach(
                installationFixture(),
                'planner',
                'standalone_tool',
                { principal: 100 },
                {},
                {}
            )
        ).rejects.toThrow('INVALID_SNAPSHOT');
    }
});
it('user given an unsupported native runtime when checking availability then receives a stable unavailable state', async () => {
    mockInvoke.mockResolvedValue({ available: false, code: 'RUNTIME_UNSUPPORTED' });
    await expect(miniappRuntime.status()).resolves.toEqual({
        available: false,
        code: 'RUNTIME_UNSUPPORTED',
    });
});
