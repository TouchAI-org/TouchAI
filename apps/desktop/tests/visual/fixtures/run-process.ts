import { createApp, h, ref } from 'vue';

import RunProcessBlock from '@/views/SearchView/components/ConversationPanel/components/RunProcessBlock.vue';

export function mountStreamingRun() {
    const root = document.createElement('div');
    root.dataset.streamingRunFixture = '';
    document.body.append(root);
    createApp({
        setup() {
            const answerStarted = ref(false);
            const answerFinished = ref(false);
            const startedAt = Date.now();
            return () => [
                h('button', { onClick: () => (answerStarted.value = true) }, 'Start answer'),
                h('button', { onClick: () => (answerFinished.value = true) }, 'Finish answer'),
                h(
                    RunProcessBlock,
                    {
                        isStreaming: !answerFinished.value,
                        canCollapse: answerStarted.value,
                        isAnswerStreaming: answerStarted.value && !answerFinished.value,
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
