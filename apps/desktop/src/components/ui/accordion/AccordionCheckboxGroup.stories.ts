import type { Meta, StoryObj } from '@storybook/vue3-vite';

import CheckboxOption from '../checkbox/CheckboxOption.vue';
import { Accordion, AccordionCheckboxGroup } from '.';

const meta = {
    title: 'Primitives/AccordionCheckboxGroup',
    component: AccordionCheckboxGroup,
    args: { value: 'settings', label: 'Settings', checked: 'indeterminate' },
} satisfies Meta<typeof AccordionCheckboxGroup>;

export default meta;
type Story = StoryObj<typeof meta>;

export const States: Story = {
    render: () => ({
        components: { Accordion, AccordionCheckboxGroup, CheckboxOption },
        template: `
            <div class="max-w-xl p-4">
                <Accordion type="multiple" :default-value="['settings', 'data']" class="space-y-4">
                    <AccordionCheckboxGroup value="settings" label="Settings" checked="indeterminate">
                        <CheckboxOption label="App preferences" description="Language and shortcuts" :checked="false" />
                        <CheckboxOption label="Model services" description="Providers, models and credentials" :checked="true" />
                    </AccordionCheckboxGroup>
                    <AccordionCheckboxGroup value="data" label="Data" :checked="false" disabled>
                        <CheckboxOption label="Conversations" description="Attachments and usage" :checked="false" disabled />
                    </AccordionCheckboxGroup>
                </Accordion>
            </div>
        `,
    }),
};
