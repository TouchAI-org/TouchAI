import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { ref } from 'vue';

import ModelCardActions from '@/views/SettingsView/components/AiServices/components/ModelCardActions.vue';

import AssistantReplyCard from './AssistantReplyCard.vue';
import { Button } from './ui/button';

const meta = {
    title: 'Conversation/AssistantReplyCard',
    component: AssistantReplyCard,
} satisfies Meta<typeof AssistantReplyCard>;
export default meta;

export const ModelSetup: StoryObj = {
    render: () => ({
        components: { AssistantReplyCard, Button },
        template: `<div class="space-y-4 p-6" data-reply-column>
            <div class="flex justify-end"><p class="rounded-message-bubble bg-message-bubble px-4 py-2 text-reading leading-relaxed" data-bubble-type>帮我整理一下今天的工作</p></div>
            <AssistantReplyCard icon="llm" title="暂无可用模型" description="消息已保留，设置好模型后可以点击继续"><template #actions><Button variant="outline">添加模型</Button></template></AssistantReplyCard>
            <AssistantReplyCard icon="llm" title="暂无默认模型" description="可以设置默认模型后点击重试或手动选择模型"><template #actions><Button variant="outline">设置默认模型</Button><Button variant="outline-neutral">手动选择模型</Button></template></AssistantReplyCard>
            <AssistantReplyCard icon="llm" title="已配置模型" description="点击重试，继续刚刚的问题"><template #actions><Button variant="outline-neutral">重试</Button></template></AssistantReplyCard>
        </div>`,
    }),
};

export const DefaultGuide: StoryObj = {
    render: () => ({
        components: { ModelCardActions, Button },
        setup: () => ({ sequence: ref<number>() }),
        template: `<div class="space-y-4 p-6"><Button @click="sequence = (sequence || 0) + 1">Locate default action</Button><div class="settings-card flex justify-between"><span>Configured model</span><ModelCardActions :is-default="false" :guide-sequence="sequence" /></div></div>`,
    }),
};
