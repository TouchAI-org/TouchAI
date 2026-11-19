import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { ref } from 'vue';

import { RadioGroup, RadioOption } from '../radio-group';
import Checkbox from './Checkbox.vue';
import CheckboxNavigationRow from './CheckboxNavigationRow.vue';

const meta = {
    title: 'Primitives/Checkbox',
    component: Checkbox,
} satisfies Meta<typeof Checkbox>;

export default meta;
type Story = StoryObj<typeof meta>;

export const States: Story = {
    render: () => ({
        components: { Checkbox },
        template: `
            <div class="flex items-center gap-6 p-4">
                <Checkbox :model-value="false" aria-label="Unselected" />
                <Checkbox :model-value="true" aria-label="Selected" />
                <Checkbox model-value="indeterminate" aria-label="Partly selected" />
                <Checkbox :model-value="true" disabled aria-label="Unavailable" />
            </div>
        `,
    }),
};

export const WithExpansion: Story = {
    render: () => ({
        components: { CheckboxNavigationRow },
        setup: () => ({ checked: ref<boolean | 'indeterminate'>(false), expanded: ref(false) }),
        template: `<div class="max-w-xl p-4">
            <CheckboxNavigationRow v-model:checked="checked" :expanded="expanded" label="运行日志" trailing="128 MB" @navigate="expanded = !expanded" />
        </div>`,
    }),
};

export const WithInlineChoices: Story = {
    render: () => ({
        components: { CheckboxNavigationRow, RadioGroup, RadioOption },
        setup: () => ({
            checked: ref<boolean | 'indeterminate'>(true),
            expanded: ref(true),
            range: ref('30'),
        }),
        template: `<div class="max-w-4xl p-4">
            <CheckboxNavigationRow v-model:checked="checked" :expanded="expanded" label="运行日志" trailing="128 MB" @navigate="expanded = !expanded">
                <template v-if="checked" #controls>
                    <RadioGroup v-model="range" variant="tags" label="清理时间范围">
                        <RadioOption variant="tag" value="all" label="全部时间" />
                        <RadioOption variant="tag" value="7" label="7天前" />
                        <RadioOption variant="tag" value="30" label="30天前" />
                        <RadioOption variant="tag" value="90" label="90天前" />
                        <RadioOption variant="tag" value="custom" label="指定日期" />
                    </RadioGroup>
                </template>
            </CheckboxNavigationRow>
        </div>`,
    }),
};
