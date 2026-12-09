import type { Meta, StoryObj } from '@storybook/vue3-vite';

import type { SessionMessage } from '@/app/api/agent/history';
import UserMessage from '@/views/SearchView/components/ConversationPanel/components/UserMessage.vue';

import lake from './photos/alpine-lake.jpg?url&no-inline';
import forest from './photos/forest.jpg?url&no-inline';
import { providePreviewCapabilities } from './previewDeps';

function message(imageCount: number, content = '看看这几张参考图。'): SessionMessage {
    return {
        id: 'attachment-layout',
        role: 'user',
        content,
        parts: [],
        timestamp: new Date().setHours(8, 2, 0, 0),
        attachments: Array.from({ length: imageCount }, (_, index) => ({
            id: `photo-${index}`,
            type: 'image',
            name: `参考图-${index + 1}.jpg`,
            path: `photo-${index}.jpg`,
            originPath: `photo-${index}.jpg`,
            preview: index % 2 ? forest : lake,
        })),
    };
}

const meta = {
    title: 'Views/SearchView/Message attachments',
    component: UserMessage,
    decorators: [
        () => ({
            setup: providePreviewCapabilities,
            template: '<div class="max-w-3xl bg-background p-8"><story /></div>',
        }),
    ],
} satisfies Meta<typeof UserMessage>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SingleImage: Story = { args: { message: message(1) } };
export const TwoImages: Story = { args: { message: message(2) } };
export const ThreeImages: Story = { args: { message: message(3) } };
export const FiveImages: Story = { args: { message: message(5) } };
export const ImagesWithoutText: Story = { args: { message: message(2, '') } };

export const Today: Story = { args: { message: message(0, '在这里查看发送时间。') } };
const yesterday = new Date();
yesterday.setDate(yesterday.getDate() - 1);
yesterday.setHours(13, 2, 0, 0);
export const Yesterday: Story = {
    args: { message: { ...message(0, '在这里查看发送时间。'), timestamp: yesterday.getTime() } },
};
