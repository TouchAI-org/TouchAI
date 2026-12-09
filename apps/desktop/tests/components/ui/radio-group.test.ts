import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { nextTick } from 'vue';

import { RadioGroup, RadioOption } from '@/components/ui/radio-group';

enableAutoUnmount(afterEach);

function mountGroup() {
    return mount(
        {
            components: { RadioGroup, RadioOption },
            data: () => ({ value: 'sessions' }),
            template: `
                <RadioGroup v-model="value" label="Database cleanup scope" test-id="cleanup-scope">
                    <RadioOption value="sessions" label="Delete all sessions" description="Messages are deleted too" />
                    <RadioOption value="messages" label="Delete all messages" />
                    <RadioOption value="all" label="All local data and settings" disabled />
                </RadioGroup>
            `,
        },
        { attachTo: document.body }
    );
}

describe('given a set of mutually exclusive choices', () => {
    it('user chooses an inline range tag then sees one selected option and can move with arrow keys', async () => {
        const view = mount(
            {
                components: { RadioGroup, RadioOption },
                data: () => ({ value: 'all' }),
                template: `<RadioGroup v-model="value" variant="tags" label="Time range">
                <RadioOption variant="tag" value="all" label="All time" />
                <RadioOption variant="tag" value="30" label="Older than 30 days" />
                <RadioOption variant="tag" value="90" label="Older than 90 days" disabled />
            </RadioGroup>`,
            },
            { attachTo: document.body }
        );
        await nextTick();
        const options = view.findAll('[role=radio]');
        expect(view.get('[role=radiogroup]').classes().sort()).toMatchSnapshot();
        expect(options[0]!.classes().sort()).toMatchSnapshot();
        await options[1]!.trigger('click');
        expect(options.map((option) => option.attributes('aria-checked'))).toEqual([
            'false',
            'true',
            'false',
        ]);
        (options[1]!.element as HTMLElement).focus();
        await options[1]!.trigger('keydown', { key: 'ArrowLeft' });
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(options[0]!.attributes('aria-checked')).toBe('true');
        await options[2]!.trigger('click');
        expect(options[0]!.attributes('aria-checked')).toBe('true');
        view.unmount();
    });
    it('user sees the current choice with black option text and a muted description', () => {
        const view = mountGroup();
        const options = view.findAll('[role=radio]');
        expect(view.get('[data-testid=cleanup-scope]').attributes('aria-label')).toBe(
            'Database cleanup scope'
        );
        expect(options).toHaveLength(3);
        expect(options[0]!.attributes('aria-checked')).toBe('true');
        expect(options[0]!.attributes('aria-label')).toBe('Delete all sessions');
        expect(view.text()).toContain('Delete all sessions');
        expect(view.text()).toContain('Messages are deleted too');
        const optionLabel = view.findAll('label')[0]!;
        expect(optionLabel.classes()).toContain('text-text-heading');
        expect(optionLabel.classes().sort()).toMatchSnapshot();
        expect(options[0]!.classes().sort()).toMatchSnapshot();
        view.unmount();
    });

    it('user selects another choice and only that choice becomes active', async () => {
        const view = mountGroup();
        (view.findAll('label')[1]!.element as HTMLElement).click();
        await nextTick();
        expect(
            view.findAll('[role=radio]').map((option) => option.attributes('aria-checked'))
        ).toEqual(['false', 'true', 'false']);
        view.unmount();
    });

    it('user moves between choices with arrow keys and the selection follows focus', async () => {
        const view = mountGroup();
        await nextTick();
        const group = view.get('[role=radiogroup]');
        expect(group.attributes('tabindex')).toBe('0');

        (group.element as HTMLElement).focus();
        await nextTick();

        let options = view.findAll('[role=radio]');
        expect(document.activeElement).toBe(options[0]!.element);
        expect(options.map((option) => option.attributes('tabindex'))).toEqual(['0', '-1', '-1']);

        await options[0]!.trigger('keydown', { key: 'ArrowDown' });
        await nextTick();
        await new Promise((resolve) => setTimeout(resolve, 0));

        options = view.findAll('[role=radio]');
        expect(document.activeElement).toBe(options[1]!.element);
        expect(options.map((option) => option.attributes('aria-checked'))).toEqual([
            'false',
            'true',
            'false',
        ]);
        view.unmount();
    });

    it('user tries to select a disabled choice and its value stays unchanged', async () => {
        const view = mountGroup();
        (view.findAll('label')[2]!.element as HTMLElement).click();
        await nextTick();
        expect(
            view.findAll('[role=radio]').map((option) => option.attributes('aria-checked'))
        ).toEqual(['true', 'false', 'false']);
        view.unmount();
    });
});
