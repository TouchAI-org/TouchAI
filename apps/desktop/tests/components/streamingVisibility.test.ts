import { useTestPrivacyWindow } from '@tests/utils/privacyWindow';

useTestPrivacyWindow();

import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick, ref } from 'vue';

import { provideMotionPreferences } from '@/composables/useMotion';
import { t } from '@/i18n';
import AssistantMessage from '@/views/SearchView/components/ConversationPanel/components/AssistantMessage.vue';
import BuiltInBashToolCallItem from '@/views/SearchView/components/ConversationPanel/components/BuiltInBashToolCallItem.vue';
import ReasoningBlock from '@/views/SearchView/components/ConversationPanel/components/ReasoningBlock.vue';

vi.mock('@/stores/askUser', () => ({ useAskUserStore: () => ({ current: null }) }));
vi.mock('@/components/MarkdownContent.vue', () => ({
    default: { props: ['content'], template: '<div>{{ content }}</div>' },
}));
enableAutoUnmount(afterEach);
afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe.each(['tips', 'reasoning', 'bash'] as const)('user views streaming %s', (kind) => {
    it('user hiding the native window stops display timers even if WebView stays visible', async () => {
        vi.useFakeTimers();
        vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
        let policy!: ReturnType<typeof provideMotionPreferences>;
        const wrapper = mount(
            defineComponent({
                setup() {
                    policy = provideMotionPreferences(ref('standard'), ref(false));
                    return () => {
                        if (kind === 'tips') {
                            return h(AssistantMessage, {
                                message: {
                                    id: 'streaming',
                                    role: 'assistant',
                                    content: '',
                                    parts: [],
                                    timestamp: Date.now(),
                                    isStreaming: true,
                                },
                            });
                        }
                        if (kind === 'reasoning') {
                            return h(ReasoningBlock, {
                                content: 'Thinking',
                                isStreaming: true,
                                startedAt: Date.now(),
                            });
                        }
                        return h(BuiltInBashToolCallItem, {
                            verbText: 'Running',
                            summaryText: 'echo hello',
                            toolCall: {
                                id: 'bash',
                                name: 'Bash',
                                namespacedName: 'builtin__bash',
                                source: 'builtin',
                                arguments: { command: 'echo hello' },
                                status: 'executing',
                                startedAt: Date.now(),
                            },
                        });
                    };
                },
            }),
            {
                global: {
                    stubs: { AppIcon: true, MotionCollapse: { template: '<div><slot /></div>' } },
                },
            }
        );
        await vi.advanceTimersByTimeAsync(50);
        const elapsed = wrapper.get(
            kind === 'tips'
                ? '[data-run-label]'
                : kind === 'reasoning'
                  ? '.reasoning-duration'
                  : '.tool-call-log-duration'
        );
        const beforeHidden = elapsed.text();
        policy.setWindowVisible(false);
        await nextTick();
        await vi.advanceTimersByTimeAsync(30_000);
        expect(elapsed.text()).toBe(beforeHidden);
        expect(vi.getTimerCount()).toBe(0);
        policy.setWindowVisible(true);
        await nextTick();
        for (const seconds of [30, 31]) {
            if (kind === 'tips') {
                expect(elapsed.text()).toBe(
                    t('assistant.run.working', {
                        duration: t('assistant.run.seconds', { seconds }),
                    })
                );
                expect(wrapper.find('.loading-tip').exists()).toBe(false);
            } else {
                expect(elapsed.text()).toContain(`${seconds}s`);
            }
            await vi.advanceTimersByTimeAsync(1_000);
        }
        wrapper.unmount();
        expect(vi.getTimerCount()).toBe(0);
    });
});
