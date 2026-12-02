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
export const Waiting: StoryObj<typeof meta> = { args: { waiting: true } };
export const Wide: StoryObj<typeof meta> = { args: { width: 1200 } };
export const Approval: StoryObj<typeof meta> = { args: { request: 'approval' } };
export const Questions: StoryObj<typeof meta> = { args: { request: 'questions' } };

export const MarkdownLinks: StoryObj = {
    render: () => ({
        components: { MarkdownContent },
        setup() {
            providePreviewCapabilities();
            const content = [
                '仅限 [qoder.com](https://qoder.com) 上的个人账户。',
                `[${'有关安装步骤和版本兼容性的详细说明'.repeat(4)}](https://qoder.com/docs#install)`,
            ].join('\n\n');
            return { content };
        },
        template: '<div class="p-4"><MarkdownContent :content="content" /></div>',
    }),
};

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
