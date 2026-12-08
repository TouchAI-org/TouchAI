import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { defineComponent } from 'vue';

import { Accordion, AccordionCheckboxGroup } from '@/components/ui/accordion';
import CheckboxOption from '@/components/ui/checkbox/CheckboxOption.vue';

enableAutoUnmount(afterEach);

describe('given a collapsible group of checkbox choices', () => {
    it.each([false, true, 'indeterminate'] as const)(
        'user sees the selection state and a heading above the options panel when the group is %s',
        async (checked) => {
            const view = mount(
                defineComponent({
                    components: { Accordion, AccordionCheckboxGroup, CheckboxOption },
                    setup: () => ({ checked }),
                    template: `
                        <Accordion type="multiple" :default-value="['settings']">
                            <AccordionCheckboxGroup value="settings" label="Settings" :checked="checked">
                                <CheckboxOption label="App preferences" description="Language and shortcuts" :checked="false" />
                            </AccordionCheckboxGroup>
                        </Accordion>
                    `,
                })
            );
            await flushPromises();
            const group = view.getComponent(AccordionCheckboxGroup);
            const toggle = view.get('button[aria-expanded]');
            const choice = view.getComponent(CheckboxOption);
            expect([
                group.classes().sort(),
                toggle.classes().sort(),
                view.get('[role=region]').classes().sort(),
                choice.classes().sort(),
            ]).toMatchSnapshot();
            expect(
                view.get('[role=checkbox][aria-label="Settings"]').attributes('aria-checked')
            ).toBe(checked === 'indeterminate' ? 'mixed' : String(checked));
            expect(toggle.attributes('aria-expanded')).toBe('true');
            const description = choice.get('button').attributes('aria-describedby');
            expect(
                choice
                    .findAll('span')
                    .find((span) => span.attributes('id') === description)
                    ?.text()
            ).toBe('Language and shortcuts');
            view.unmount();
        }
    );
});

describe('given a selected checkbox option', () => {
    it('user sees the checkbox mark the choice without a filled row background', async () => {
        const view = mount(
            defineComponent({
                components: { CheckboxOption },
                template: `
                    <CheckboxOption label="Conversations" description="Attachments and usage" :checked="true" />
                `,
            })
        );
        await flushPromises();
        const choice = view.getComponent(CheckboxOption);
        expect(choice.classes()).toMatchSnapshot();
        expect(choice.get('button[role=checkbox]').attributes('aria-checked')).toBe('true');
        expect(choice.find('.bg-canvas-sunken').exists()).toBe(false);
        view.unmount();
    });
});
