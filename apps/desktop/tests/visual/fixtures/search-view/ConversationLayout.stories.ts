import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { ref } from 'vue';

import MarkdownContent from '@/components/MarkdownContent.vue';
import ReasoningBlock from '@/views/SearchView/components/ConversationPanel/components/ReasoningBlock.vue';

import ConversationLayout from './ConversationLayout.vue';
import { providePreviewCapabilities } from './previewDeps';

const meta = {
    title: 'Views/SearchView/Conversation layout',
    component: ConversationLayout,
} satisfies Meta<typeof ConversationLayout>;

export default meta;
export const Scrolling: StoryObj<typeof meta> = {};
export const Short: StoryObj<typeof meta> = { args: { short: true } };
export const Privacy: StoryObj<typeof meta> = { args: { privacy: true } };
export const TooltipFixtures: StoryObj<typeof meta> = { args: { tooltipFixtures: true } };
export const Waiting: StoryObj<typeof meta> = { args: { waiting: true, streamingCode: false } };
export const FollowUp: StoryObj<typeof meta> = { args: { previousTurns: 1 } };
export const AutomaticScrolling: StoryObj<typeof meta> = {
    args: { previousTurns: 12, automaticScroll: true },
};
export const AutomaticScrollingUnmarked: StoryObj<typeof meta> = {
    args: { ...AutomaticScrolling.args, finalPhase: 'unmarked' },
};
export const Wide: StoryObj<typeof meta> = { args: { width: 1200 } };
export const Approval: StoryObj<typeof meta> = { args: { request: 'approval' } };
export const Questions: StoryObj<typeof meta> = { args: { request: 'questions' } };

export const ReadingType: StoryObj = {
    render: () => ({
        components: { MarkdownContent, ReasoningBlock },
        setup() {
            providePreviewCapabilities();
            const content = '文件位于 `docs/说明.md`。\n\n```text\nliteral_output_01\n```';
            return { content };
        },
        template: `<div class="p-4"><MarkdownContent :content="content" /><ReasoningBlock :content="content" :is-streaming="false" /></div>`,
    }),
};

export const LiveText: StoryObj = {
    render: (args) => ({
        components: { MarkdownContent },
        setup() {
            providePreviewCapabilities();
            const inlineCode = Boolean((args as { inlineCode?: boolean }).inlineCode);
            const content = ref(inlineCode ? '`read' : 'The answer is');
            const streaming = ref(true);
            function append() {
                content.value += inlineCode ? 'y' : ' ready';
            }
            function finish() {
                if (inlineCode) content.value += '`';
                streaming.value = false;
            }
            return { content, streaming, append, finish };
        },
        template: `<div class="p-4"><MarkdownContent data-testid="live-markdown-answer" :content="content" :streaming="streaming" :final="!streaming" /><button data-testid="append-live-answer" @click="append">Append</button><button data-testid="finish-live-answer" @click="finish">Finish</button></div>`,
    }),
};

export const LiveInlineCode: StoryObj = { ...LiveText, args: { inlineCode: true } };

export const LiveReasoning: StoryObj = {
    render: () => ({
        components: { ReasoningBlock },
        setup() {
            providePreviewCapabilities();
            const batch = (start: number) =>
                Array.from(
                    { length: 18 },
                    (_, i) => `Thought ${start + i}: a paragraph of reasoning.`
                ).join('\n\n');
            const content = ref(batch(1));
            const live = ref(true);
            let next = 19;
            function append() {
                content.value += `\n\n${batch(next)}`;
                next += 18;
            }
            return { content, live, append };
        },
        template: `<div class="p-4"><ReasoningBlock :content="content" :is-streaming="live" /><button @click="append">Append paragraphs</button><button @click="live = false">Finish</button></div>`,
    }),
};
