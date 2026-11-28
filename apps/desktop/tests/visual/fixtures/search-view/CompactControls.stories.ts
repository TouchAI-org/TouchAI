import type { Meta, StoryObj } from '@storybook/vue3-vite';

import CompactControls from './CompactControls.vue';

const meta = {
    title: 'Views/SearchView/Compact controls',
    component: CompactControls,
} satisfies Meta<typeof CompactControls>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Approval: Story = {};
export const Questions: Story = { args: { mode: 'questions' } };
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
export const Code: Story = { args: { mode: 'code' } };
