import { createApp, h, ref } from 'vue';

import RunProcessBlock from '@/views/SearchView/components/ConversationPanel/components/RunProcessBlock.vue';

export function mountStreamingRun() {
    const root = document.createElement('div');
    root.dataset.streamingRunFixture = '';
    document.body.append(root);
    createApp({
        setup() {
            const answerStarted = ref(false);
            const startedAt = Date.now();
            return () => [
                h('button', { onClick: () => (answerStarted.value = true) }, 'Start answer'),
                h(
                    RunProcessBlock,
                    {
                        isStreaming: true,
                        canCollapse: answerStarted.value,
                        isAnswerStreaming: answerStarted.value,
                        timestamp: startedAt,
                        startedAt,
                    },
                    () => h('p', 'Process output')
                ),
                answerStarted.value ? h('p', { 'data-final-answer': '' }, 'Final answer') : null,
            ];
        },
    }).mount(root);
}
