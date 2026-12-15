import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { ref } from 'vue';

import MarkdownContent from '@/components/MarkdownContent.vue';
import { useSettingsStore } from '@/stores/settings';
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
export const FontSize: StoryObj<typeof meta> = {
    render: () => ({
        components: { ConversationLayout },
        setup() {
            const reply = 'Reading example\n\n```ts\n' + 'console.log(42);\n'.repeat(400);
            function resize(size: number) {
                useSettingsStore().settings.conversationFontSize = size;
            }
            return { reply, resize };
        },
        template: `<ConversationLayout waiting :initial-reply="reply" /><button v-for="size in [12, 15, 24]" :key="size" @click="resize(size)">{{ size }} px</button>`,
    }),
};
export const Privacy: StoryObj<typeof meta> = { args: { privacy: true } };
export const TooltipFixtures: StoryObj<typeof meta> = { args: { tooltipFixtures: true } };
export const Waiting: StoryObj<typeof meta> = { args: { waiting: true } };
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
