import { installTestMiniapps } from '@tests/utils/miniappHost';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { AppEvent, eventService } from '@/app/workflows/windows/events';
import MiniappConversation from '@/components/MiniappConversation.vue';
import { readMiniappHistoryPart } from '@/types/miniapp/conversation';

import { interceptTauriInvoke, type TauriInvokeCall } from '../utils/tauri';

installTestMiniapps();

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
enableAutoUnmount(afterEach);
beforeEach(() => mockInvoke.mockReset());
const reference = {
    formatVersion: 1,
    appId: 'ff7d56e2-10fa-4b21-8df7-e61a05a18230',
    revisionId: `sha256:${'a'.repeat(64)}`,
    instanceId: '915d4db7-2065-49fb-9a88-fb197b9d264f',
    entryId: 'calculator',
    mode: 'conversation_app',
    invocationId: 'f8e407c2-d158-4165-8aa3-0941abaf346d',
    conversationId: 'conversation-stable-identity',
    checkpointId: '0c1d9734-594b-41f3-9a86-bfc20af7bf6a',
    title: 'Loan calculator',
    parameters: { principal: 100, currency: 'CNY' },
    fixedBindings: { currency: 'CNY' },
    schemaVersion: 1,
};
const part = readMiniappHistoryPart({
    id: 12,
    content: 'Loan calculator · CNY',
    data: JSON.stringify(reference),
});
const nonce = '5559cdf2-60de-4643-8da6-b80d2e84f2ed';
const view = {
    nonce,
    url: `https://miniapp-${nonce}.invalid/conversation.html`,
    instance: {
        formatVersion: 1,
        generation: 1,
        instanceId: reference.instanceId,
        appId: reference.appId,
        revisionId: reference.revisionId,
        entryId: reference.entryId,
        mode: 'conversation_app',
        parameters: reference.parameters,
        fixedBindings: reference.fixedBindings,
        conversationId: reference.conversationId,
        invocationId: reference.invocationId,
        schemaVersion: 1,
        restore: false,
    },
};
function mountedResult(command: string) {
    return command === 'miniapp_list_results' ? { reference, results: [] } : view;
}

it('user given historical app output when reading then sees a summary without starting code', () => {
    const wrapper = mount(MiniappConversation, { props: { part } });
    expect(wrapper.text()).toContain('Loan calculator');
    expect(wrapper.find('iframe').exists()).toBe(false);
    expect(mockInvoke).not.toHaveBeenCalled();
});
it('user given a valid historical app when continuing then attaches its exact instance and closes it explicitly', async () => {
    mockInvoke.mockImplementation((command) => Promise.resolve(mountedResult(command)));
    const wrapper = mount(MiniappConversation, { props: { part } });
    await wrapper.get('[data-testid="miniapp-continue"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('iframe').attributes('src')).toBe(view.url);
    expect(mockInvoke).toHaveBeenCalledWith(
        'miniapp_attach_conversation',
        expect.objectContaining({ partId: 12 })
    );
    const frame = wrapper.get('iframe').element;
    await wrapper.setProps({
        part: readMiniappHistoryPart({
            id: 12,
            content: part.summary,
            data: JSON.stringify(reference),
        }),
    });
    await flushPromises();
    expect(wrapper.get('iframe').element).toBe(frame);
    await wrapper.get('[data-testid="miniapp-close"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('iframe').exists()).toBe(false);
    expect(mockInvoke).toHaveBeenCalledWith('miniapp_detach', { nonce });
});
it('user given an unavailable app when continuing then retains the summary and can retry', async () => {
    mockInvoke.mockImplementation((command) =>
        command === 'miniapp_attach_conversation'
            ? Promise.reject('APP_DISABLED')
            : Promise.resolve(
                  command === 'miniapp_list_results' ? { reference, results: [] } : undefined
              )
    );
    const wrapper = mount(MiniappConversation, { props: { part } });
    await wrapper.get('[data-testid="miniapp-continue"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="miniapp-continue"]').attributes('data-action-state')).toBe(
        'failed'
    );
    expect(wrapper.find('iframe').exists()).toBe(false);
    expect(wrapper.get('[data-testid="miniapp-continue"]').attributes('disabled')).toBeUndefined();
});
it('user given an attachment in progress when leaving history then late native resources are released', async () => {
    let resolve!: (value: unknown) => void;
    mockInvoke.mockImplementation((command) =>
        command === 'miniapp_attach_conversation'
            ? new Promise((done) => {
                  resolve = done;
              })
            : Promise.resolve(
                  command === 'miniapp_list_results' ? { reference, results: [] } : undefined
              )
    );
    const wrapper = mount(MiniappConversation, { props: { part } });
    await wrapper.get('[data-testid="miniapp-continue"]').trigger('click');
    await flushPromises();
    wrapper.unmount();
    resolve(view);
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith('miniapp_detach', { nonce });
});
it('user given an active view when the app is disabled then loses execution while saved parameters remain', async () => {
    mockInvoke.mockImplementation((command) => Promise.resolve(mountedResult(command)));
    const wrapper = mount(MiniappConversation, { props: { part } });
    await wrapper.get('[data-testid="miniapp-continue"]').trigger('click');
    await flushPromises();
    await eventService.emit(AppEvent.MINIAPP_REVOKED, reference.appId);
    await flushPromises();
    expect(wrapper.find('iframe').exists()).toBe(false);
    expect(wrapper.text()).toContain('CNY');
    expect(wrapper.get('[data-testid="miniapp-continue"]').attributes('data-action-state')).toBe(
        'failed'
    );
});
it('user given an active conversation app when its instance is paused then only that view closes and its history stays readable', async () => {
    mockInvoke.mockImplementation((command) => Promise.resolve(mountedResult(command)));
    const wrapper = mount(MiniappConversation, { props: { part } });
    await wrapper.get('[data-testid="miniapp-continue"]').trigger('click');
    await flushPromises();
    await eventService.emit(AppEvent.MINIAPP_INSTANCE_STOPPED, {
        appId: reference.appId,
        instanceId: 'another-instance',
    });
    await flushPromises();
    expect(wrapper.find('iframe').exists()).toBe(true);
    await eventService.emit(AppEvent.MINIAPP_INSTANCE_STOPPED, {
        appId: reference.appId,
        instanceId: reference.instanceId,
    });
    await flushPromises();
    expect(wrapper.find('iframe').exists()).toBe(false);
    expect(wrapper.text()).toContain('CNY');
});
