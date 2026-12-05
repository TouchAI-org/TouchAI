import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { onBeforeUnmount, ref } from 'vue';

import KeyValueRows from '@/views/SettingsView/components/McpTools/components/KeyValueRows.vue';
import SectionTabs from '@/views/SettingsView/components/SectionTabs.vue';

import AssistantReplyCard from './AssistantReplyCard.vue';
import MotionContent from './MotionContent.vue';
import StatusDialog from './StatusDialog.vue';
import { Accordion, AccordionCheckboxGroup } from './ui/accordion';
import { Button } from './ui/button';
import CheckboxOption from './ui/checkbox/CheckboxOption.vue';
import DateRangePicker from './ui/date-range-picker/DateRangePicker.vue';

const meta = { title: 'Motion/InteractionTour' } satisfies Meta;
export default meta;

// Deterministic presentation fixtures; no settings, model requests or storage writes.
export const All: StoryObj = {
    render: () => ({
        components: {
            AssistantReplyCard,
            MotionContent,
            StatusDialog,
            Accordion,
            AccordionCheckboxGroup,
            CheckboxOption,
            Button,
            DateRangePicker,
            KeyValueRows,
            SectionTabs,
        },
        setup() {
            const group = ref<string[]>([]);
            const state = ref(0);
            const tab = ref('config');
            const rows = ref([{ key: 'Accept', value: 'application/json' }]);
            const running = ref(false);
            const phase = ref('准备开始');
            const statusOpen = ref(false);
            const status = ref<'loading' | 'success' | 'error'>('loading');
            const titles = ['暂无可用模型', '暂无默认模型', '已配置模型'];
            const descriptions = [
                '消息已保留，设置好模型后可以点击继续',
                '可以设置默认模型后点击重试或手动选择模型',
                '点击重试，继续刚刚的问题',
            ];
            let disposed = false;
            let timer: ReturnType<typeof setTimeout> | undefined;
            onBeforeUnmount(() => {
                disposed = true;
                clearTimeout(timer);
            });
            const pause = () =>
                new Promise<void>((resolve) => {
                    timer = setTimeout(resolve, 1400);
                });
            async function play() {
                if (running.value) return;
                running.value = true;
                group.value = [];
                state.value = 0;
                tab.value = 'config';
                rows.value = [{ key: 'Accept', value: 'application/json' }];
                const steps: [string, () => void][] = [
                    [
                        '日期面板 · 打开',
                        () =>
                            document
                                .querySelector<HTMLButtonElement>(
                                    '[data-testid="tour-date-trigger"]'
                                )
                                ?.click(),
                    ],
                    [
                        '日期面板 · 收起',
                        () =>
                            document.dispatchEvent(
                                new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
                            ),
                    ],
                    [
                        '备份范围 · 展开',
                        () => {
                            group.value = ['settings'];
                        },
                    ],
                    [
                        '备份范围 · 收起',
                        () => {
                            group.value = [];
                        },
                    ],
                    [
                        '模型卡片 · 暂无默认模型',
                        () => {
                            state.value = 1;
                        },
                    ],
                    [
                        '模型卡片 · 已配置模型',
                        () => {
                            state.value = 2;
                        },
                    ],
                    [
                        '详情切换 · 工具',
                        () => {
                            tab.value = 'tools';
                        },
                    ],
                    [
                        '详情切换 · 配置',
                        () => {
                            tab.value = 'config';
                        },
                    ],
                    [
                        '表单 · 添加一行',
                        () => {
                            rows.value.push({ key: 'X-Project', value: 'TouchAI' });
                        },
                    ],
                    [
                        '表单 · 删除一行',
                        () => {
                            rows.value.splice(0, 1);
                        },
                    ],
                    [
                        '操作弹窗 · 处理中',
                        () => {
                            status.value = 'loading';
                            statusOpen.value = true;
                        },
                    ],
                    [
                        '操作弹窗 · 完成',
                        () => {
                            status.value = 'success';
                        },
                    ],
                    [
                        '操作弹窗 · 错误反馈',
                        () => {
                            status.value = 'error';
                        },
                    ],
                    [
                        '操作弹窗 · 关闭',
                        () => {
                            statusOpen.value = false;
                        },
                    ],
                ];
                await pause();
                for (const [label, action] of steps) {
                    if (disposed) return;
                    phase.value = label;
                    action();
                    await pause();
                }
                phase.value = '演示完成';
                running.value = false;
            }
            return {
                group,
                state,
                tab,
                rows,
                running,
                phase,
                statusOpen,
                status,
                titles,
                descriptions,
                play,
            };
        },
        template: `
            <main class="mx-auto max-w-6xl space-y-6 p-8">
                <header class="flex items-center justify-between">
                    <div><h1 class="text-lg font-semibold">TouchAI · 组件交互动效</h1><p class="mt-2 text-sm text-text-secondary">{{ phase }}</p></div>
                    <Button variant="outline-neutral" :disabled="running" @click="play">播放交互</Button>
                </header>
                <div class="grid grid-cols-2 items-start gap-8">
                    <div class="space-y-6">
                        <section class="settings-card space-y-4">
                            <h2 class="settings-section-title">日期与备份范围</h2>
                            <div class="w-60"><DateRangePicker test-id="tour-date" label="清理时间范围" placeholder="指定日期" locale="zh-CN" previous-month-label="上个月" next-month-label="下个月" preset="all" :presets="[{value:'all',label:'全部时间'}, {value:'7',label:'7天前'}, {value:'30',label:'30天前'}]" /></div>
                            <Accordion type="multiple" v-model="group">
                                <AccordionCheckboxGroup value="settings" label="应用设置" :checked="true">
                                    <CheckboxOption label="通用偏好" description="语言、快捷键与外观" :checked="true" />
                                    <CheckboxOption label="模型服务" description="供应商与模型配置" :checked="true" />
                                </AccordionCheckboxGroup>
                            </Accordion>
                        </section>
                        <section class="settings-card space-y-4">
                            <SectionTabs v-model="tab" :tabs="[{value:'config',label:'配置'}, {value:'tools',label:'工具'}]" />
                            <MotionContent :content-key="tab">
                                <KeyValueRows v-if="tab === 'config'" v-model:rows="rows" title="HTTP 请求头" key-placeholder="键" value-placeholder="值" />
                                <div v-else class="space-y-3"><h3 class="font-medium">可用工具</h3><p class="text-sm text-text-secondary">读取文件 · 搜索内容 · 浏览网页</p></div>
                            </MotionContent>
                        </section>
                    </div>
                    <section class="space-y-4">
                        <div class="flex justify-end"><p class="rounded-message-bubble bg-message-bubble px-4 py-2 text-reading leading-relaxed">帮我整理一下今天的工作</p></div>
                        <AssistantReplyCard icon="llm" :title="titles[state]" :description="descriptions[state]">
                            <template #actions>
                                <Button v-if="state === 0" variant="outline">添加模型</Button>
                                <template v-else-if="state === 1"><Button variant="outline">设置默认模型</Button><Button variant="outline-neutral">手动选择模型</Button></template>
                                <Button v-else variant="outline-neutral">重试</Button>
                            </template>
                        </AssistantReplyCard>
                    </section>
                </div>
                <StatusDialog :open="statusOpen" :status="status" :title="status === 'loading' ? '正在导出' : status === 'success' ? '导出完成' : '导出失败'" :message="status === 'loading' ? '正在整理所选内容…' : status === 'success' ? '备份文件已准备就绪' : '请检查保存位置后重试'" />
            </main>`,
    }),
};
