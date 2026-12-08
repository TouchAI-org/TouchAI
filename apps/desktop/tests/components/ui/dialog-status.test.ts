import DialogStatus from '@components/ui/dialog/DialogStatus.vue';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { DialogRoot } from 'reka-ui';
import { afterEach, describe, expect, it } from 'vitest';
import { defineComponent } from 'vue';

enableAutoUnmount(afterEach);

describe('given shared operation dialog headings', () => {
    it('user opens a dialog with center alignment then sees its title and description in the shared style', () => {
        const wrapper = mount(DialogRoot, {
            slots: {
                default: defineComponent({
                    components: { DialogStatus },
                    template:
                        '<DialogStatus title="Move data" message="TouchAI restarts when ready" icon="information-circle" />',
                }),
            },
        });
        const heading = wrapper.getComponent(DialogStatus);
        expect(heading.get('h2').text()).toBe('Move data');
        expect(heading.get('p').text()).toBe('TouchAI restarts when ready');
        expect(
            [heading.element, ...heading.element.querySelectorAll('[class]')].map((element) =>
                element.getAttribute('class')
            )
        ).toMatchSnapshot();
        wrapper.unmount();
    });
});
