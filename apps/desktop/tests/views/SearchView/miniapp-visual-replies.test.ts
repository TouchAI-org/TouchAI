import { installTestMiniapps } from '@tests/utils/miniappHost';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, expect, it } from 'vitest';

import type { SessionMessage } from '@/modules/agent/contracts/history';
import { readMiniappHistoryPart } from '@/types/miniapp/conversation';
import AssistantMessage from '@/views/SearchView/components/ConversationPanel/components/AssistantMessage.vue';

import { useTestPrivacyApi } from '../../utils/privacyApi';
import { getTauriInvokeCalls } from '../../utils/tauri';

installTestMiniapps();
useTestPrivacyApi();

enableAutoUnmount(afterEach);

it('user given a saved Miniapp result containing visual code when reading it then sees literal text without executable reply surfaces', async () => {
    const content =
        'Calculator\n```touchai-artifact\n<script>bad()</script>\n```\n```openui-lang\nroot = Root([])\n```';
    const wrapper = mount(AssistantMessage, {
        props: {
            message: {
                id: 'result',
                role: 'assistant',
                content,
                timestamp: 1,
                parts: [{ id: 'result-text', type: 'text', content, presentation: 'plain' }],
            },
        },
        global: { plugins: [createPinia()] },
    });
    await flushPromises();
    expect(wrapper.get('[data-testid="miniapp-result"]').text()).toBe(content);
    expect(wrapper.find('iframe').exists()).toBe(false);
    expect(wrapper.find('[data-testid="openui-reply"]').exists()).toBe(false);
    expect(wrapper.find('script').exists()).toBe(false);
});

it('user given a mixed reply when streaming finishes then sees separate visual surfaces without automatically starting the saved app', async () => {
    const content =
        'A saved calculation\n```openui-lang\nroot = Root([Metric("Total", "42")])\n```\n```touchai-artifact\n<output>Artifact output</output>\n```';
    const part = readMiniappHistoryPart({
        id: 12,
        content: 'Saved calculator',
        data: JSON.stringify({
            formatVersion: 1,
            appId: 'ff7d56e2-10fa-4b21-8df7-e61a05a18230',
            revisionId: `sha256:${'a'.repeat(64)}`,
            instanceId: '915d4db7-2065-49fb-9a88-fb197b9d264f',
            entryId: 'calculator',
            mode: 'conversation_app',
            invocationId: 'f8e407c2-d158-4165-8aa3-0941abaf346d',
            conversationId: 'conversation-stable-identity',
            checkpointId: '0c1d9734-594b-41f3-9a86-bfc20af7bf6a',
            title: 'Saved calculator',
            parameters: { currency: 'CNY' },
            fixedBindings: { currency: 'CNY' },
            schemaVersion: 1,
        }),
    });
    const message: SessionMessage = {
        id: 'reply',
        role: 'assistant',
        content,
        timestamp: 1,
        isStreaming: true,
        parts: [{ id: 'text', type: 'text', content }, part],
    };
    const wrapper = mount(AssistantMessage, {
        props: { message },
        global: { plugins: [createPinia()] },
    });
    await flushPromises();
    expect(wrapper.get('[data-testid="openui-reply"]').text()).toContain('42');
    expect(wrapper.get('[data-testid="miniapp-conversation"]').text()).toContain(
        'Saved calculator'
    );
    expect(wrapper.find('iframe').exists()).toBe(false);
    expect(wrapper.find('[data-testid="miniapp-artifact-convert"]').exists()).toBe(false);
    expect(getTauriInvokeCalls().some((call) => call.cmd === 'miniapp_attach_conversation')).toBe(
        false
    );
    await wrapper.setProps({ message: { ...message, isStreaming: false } });
    await flushPromises();
    expect(wrapper.findAll('iframe')).toHaveLength(1);
    expect(wrapper.get('iframe').attributes('sandbox')).toBe('allow-scripts');
    expect(wrapper.get('iframe').attributes('srcdoc')).toContain('Artifact output');
    expect(wrapper.find('[data-testid="miniapp-artifact-convert"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="miniapp-continue"]').exists()).toBe(true);
    expect(getTauriInvokeCalls().some((call) => call.cmd === 'miniapp_attach_conversation')).toBe(
        false
    );
});
