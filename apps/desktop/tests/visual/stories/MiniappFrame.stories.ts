import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { provide } from 'vue';
import { onUnmounted, ref } from 'vue';

import { miniappsApiKey } from '@/app/api/miniapps';
import { assembleMiniappsWindow } from '@/app/composition/miniapps';
import MiniappFrame from '@/components/MiniappFrame.vue';
import { createMiniappFrameSource } from '@/components/miniapps/document';
import jsonTool from '@/components/miniapps/examples/json-tool.html?raw';
import loanPlanner from '@/components/miniapps/examples/loan-planner.html?raw';
import { Button } from '@/components/ui/button';
import { dispatchVisualReplyThemeChange } from '@/utils/visualReply/theme';

const meta = {
    decorators: [
        () => ({
            setup() {
                provide(miniappsApiKey, assembleMiniappsWindow());
            },
            template: '<story />',
        }),
    ],
    title: 'Miniapps/HTML runtime',
    component: MiniappFrame,
    render: (args) => ({
        components: { MiniappFrame, Button },
        setup() {
            const visible = ref(true);
            const dark = ref(false);
            const status = ref('loading');
            const colors = {
                '--color-text-primary': '#edf1fa',
                '--color-text-secondary': '#b3bdd0',
                '--color-surface-raised': '#161c2d',
                '--color-border-subtle': '#607087',
            };
            const style = document.documentElement.style;
            const original = Object.keys(colors).map((name) => ({
                name,
                value: style.getPropertyValue(name),
                priority: style.getPropertyPriority(name),
            }));
            const restore = () => {
                for (const { name, value, priority } of original) {
                    if (value) style.setProperty(name, value, priority);
                    else style.removeProperty(name);
                }
            };
            onUnmounted(restore);
            const toggleTheme = () => {
                dark.value = !dark.value;
                if (dark.value)
                    for (const [name, value] of Object.entries(colors))
                        style.setProperty(name, value);
                else restore();
                dispatchVisualReplyThemeChange();
            };
            return { args, visible, status, toggleTheme };
        },
        template: `<main class="mx-auto max-w-3xl space-y-5 p-6">
            <div class="flex items-center gap-3">
                <Button variant="outline" @click="toggleTheme">Toggle theme</Button>
                <Button variant="outline" @click="visible = !visible">Toggle app</Button>
                <output data-testid="runtime-status">{{ status }}</output>
            </div>
            <MiniappFrame v-if="visible" v-bind="args" @ready="status = 'ready'" @error="status = $event" @dispose="status = 'disposed'" />
        </main>`,
    }),
} satisfies Meta<typeof MiniappFrame>;
export default meta;
type Story = StoryObj<typeof meta>;

export const FixedParameters: Story = {
    args: {
        title: 'Loan planner',
        source: createMiniappFrameSource({
            html: loanPlanner,
            parameters: { currency: 'CNY', termMonths: 360 },
        }),
    },
};

export const IndependentStyles: Story = {
    args: {
        title: 'JSON formatter',
        source: createMiniappFrameSource({ html: jsonTool, bindTheme: false }),
    },
};

export const InvalidDocument: Story = {
    args: { title: 'Invalid document', source: '{}' },
};
