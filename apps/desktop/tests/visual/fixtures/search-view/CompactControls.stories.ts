import type { Meta, StoryObj } from '@storybook/vue3-vite';

import CompactControls from './CompactControls.vue';
import imagePreview from './photos/alpine-lake.jpg?url&no-inline';

const meta = {
    title: 'Views/SearchView/Compact controls',
    component: CompactControls,
} satisfies Meta<typeof CompactControls>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Approval: Story = {};
export const Questions: Story = { args: { mode: 'questions' } };
export const LongOptions: Story = {
    args: {
        mode: 'questions',
        height: 560,
        questions: [
            {
                id: 'delivery-mode',
                title: '装哪种模式？',
                layout: 'stacked',
                skippable: true,
                options: [
                    {
                        id: 'artifacts',
                        title: '仅 Artifacts（推荐）',
                        description:
                            '画板、文档、白板、HTML、幻灯片、报告、分镜、验收与批注回传 Agent。Agent 会将产出整理成可直接查看和交付的完整结果。',
                    },
                    {
                        id: 'workflow',
                        title: '完整工作流',
                        description:
                            '在 Artifacts 之上增加技能，并让每个任务强制经过 Brainstorm、Spec、TDD、构建与验收，适合需要完整过程记录和严格质量门槛的项目。',
                    },
                ],
            },
        ],
    },
};
export const ReferenceQuestions: Story = {
    args: {
        mode: 'questions',
        height: 560,
        questions: [
            {
                id: 'auth',
                title: '你希望使用哪种身份验证方式？',
                layout: 'stacked',
                allowOther: true,
                otherPlaceholder: '其他方式…',
                options: [
                    { id: 'session', title: 'Session Cookie' },
                    { id: 'jwt', title: 'JWT Bearer' },
                    { id: 'oauth', title: 'OAuth' },
                ],
            },
            {
                id: 'features',
                title: '需要支持哪些登录方式？',
                layout: 'stacked',
                multiSelect: true,
                options: [
                    { id: 'email', title: '邮箱与密码' },
                    { id: 'passkey', title: '通行密钥' },
                    { id: 'github', title: 'GitHub 账号' },
                ],
            },
            {
                id: 'expiry',
                title: '登录状态需要保留多久？',
                layout: 'stacked',
                options: [
                    { id: 'day', title: '一天' },
                    { id: 'week', title: '一周' },
                    { id: 'month', title: '一个月' },
                ],
            },
        ],
    },
};
export const Skills: Story = { args: { mode: 'skills' } };
export const Files: Story = { args: { mode: 'files' } };
export const Caret: Story = { args: { mode: 'caret' } };
export const FileDraft: Story = {
    args: {
        mode: 'caret',
        height: 112,
        initialAttachments: [
            {
                id: 'draft-file',
                type: 'file',
                name: '2025-07-11 项目记录.pdf',
                path: 'draft-file.pdf',
                originPath: 'draft-file.pdf',
            },
        ],
    },
};
export const ImageDraft: Story = {
    args: {
        mode: 'caret',
        height: 112,
        initialAttachments: [
            {
                id: 'draft-image',
                type: 'image',
                name: '15666921975240585202.png',
                path: 'draft-image.png',
                originPath: 'draft-image.png',
                preview: imagePreview,
            },
        ],
    },
};
export const Code: Story = { args: { mode: 'code', streamingCode: false } };
