import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { ref } from 'vue';

import AlertMessage from '@/components/AlertMessage.vue';
import { Button } from '@/components/ui/button';
import { setLocale } from '@/i18n';

const meta = {
    title: 'UI/Notifications',
    component: AlertMessage,
    render: () => ({
        components: { AlertMessage, Button },
        setup() {
            setLocale('zh-CN');
            const alerts = ref<InstanceType<typeof AlertMessage> | null>(null);
            const showSearchErrors = () => {
                alerts.value?.error('搜索设置保存失败，请重试。', 10_000);
                alerts.value?.error('搜索设置保存失败，请重试。', 10_000);
            };
            return { alerts, showSearchErrors };
        },
        template: `
            <div class="min-h-80 bg-background p-6 pt-40 font-serif">
                <AlertMessage ref="alerts" />
                <div class="flex flex-wrap gap-3">
                    <Button @click="alerts?.success('设置已保存')">保存成功</Button>
                    <Button variant="secondary" @click="alerts?.error('保存失败，请检查本地目录的写入权限后重试。现有设置已保留。')">保存失败</Button>
                    <Button variant="secondary" @click="alerts?.warning('备份尚未完成')">备份提醒</Button>
                    <Button variant="secondary" @click="alerts?.info('当前已是最新版本')">版本信息</Button>
                    <Button variant="secondary" @click="showSearchErrors">搜索保存失败</Button>
                </div>
            </div>`,
    }),
} satisfies Meta<typeof AlertMessage>;

export default meta;
type Story = StoryObj<typeof meta>;
export const Settings: Story = {};
