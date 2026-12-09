import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setLocale } from '@/i18n';
import AskUserQuestions from '@/views/SearchView/components/AskUser/AskUserQuestions.vue';

enableAutoUnmount(afterEach);

// Given a question with letter-labelled options, choosing an answer keeps it editable.
// Only Continue submits it; option shortcuts must not consume free-text composition.
const questions = [
    {
        id: 'auth',
        title: 'Which authentication approach?',
        options: [
            { id: 'cookie', title: 'Session cookies' },
            { id: 'jwt', title: 'JWT bearer' },
            { id: 'oauth', title: 'OAuth only', disabled: true },
        ],
        allowOther: true,
    },
];

beforeEach(() => {
    setLocale('en-US');
    vi.stubGlobal(
        'ResizeObserver',
        class {
            observe() {}
            unobserve() {}
            disconnect() {}
        }
    );
});

function mountQuestion() {
    return mount(AskUserQuestions, { props: { questions }, attachTo: document.body });
}

function press(key: string, target: Element = document.body, extra: KeyboardEventInit = {}) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra });
    target.dispatchEvent(event);
    return event;
}

describe('user reviews a letter-labelled answer before sending it', () => {
    it('user given a single-choice question when choosing an option then stays on the question until confirming', async () => {
        const wrapper = mountQuestion();
        const second = wrapper.findAll('[role="radio"]')[1]!;
        expect(second.text()).toContain('B');
        await second.trigger('click');
        expect(second.attributes('aria-checked')).toBe('true');
        expect(wrapper.emitted('complete')).toBeUndefined();
        await wrapper.get('button[data-slot="ask-user-continue"]').trigger('click');
        expect(wrapper.emitted('complete')?.[0]?.[0]).toMatchObject({
            auth: { selectedIds: ['jwt'] },
        });
    });

    it('user given letter-labelled options when pressing a displayed letter then selects it and confirms with Control Enter', async () => {
        const wrapper = mountQuestion();
        press('b');
        await wrapper.vm.$nextTick();
        expect(wrapper.findAll('[role="radio"]')[1]!.attributes('aria-checked')).toBe('true');
        expect(wrapper.emitted('complete')).toBeUndefined();
        await wrapper
            .get('.ask-user-questions-root')
            .trigger('keydown', { key: 'Enter', ctrlKey: true });
        expect(wrapper.emitted('complete')?.[0]?.[0]).toMatchObject({
            auth: { selectedIds: ['jwt'] },
        });
    });

    it('user given an other-answer option when pressing its letter then can type without activating options', async () => {
        const wrapper = mountQuestion();
        press('D');
        await wrapper.vm.$nextTick();
        const input = wrapper.get('input');
        expect(document.activeElement).toBe(input.element);
        expect(press('b', input.element).defaultPrevented).toBe(false);
        expect(wrapper.emitted('update:answers')).toBeUndefined();
    });

    it('user given letter shortcuts when composing text or holding a letter then does not accidentally choose an answer', async () => {
        const wrapper = mountQuestion();
        press('b', document.body, { isComposing: true });
        press('b', document.body, { repeat: true });
        press('c');
        await wrapper.vm.$nextTick();
        expect(wrapper.emitted('update:answers')).toBeUndefined();
        expect(
            wrapper.get('button[data-slot="ask-user-continue"]').attributes('disabled')
        ).toBeDefined();
    });

    it('user given a selected option when replacing it with their own answer then submits only the typed answer', async () => {
        const wrapper = mountQuestion();
        await wrapper.findAll('[role="radio"]')[0]!.trigger('click');
        await wrapper.get('input').setValue('  Use a trusted provider  ');
        await wrapper.get('button[data-slot="ask-user-continue"]').trigger('click');
        expect(wrapper.emitted('complete')?.[0]?.[0]).toMatchObject({
            auth: { selectedIds: [], otherText: 'Use a trusted provider' },
        });
    });

    it('user given their own answer when replacing it with a listed choice then submits only that choice', async () => {
        const wrapper = mountQuestion();
        await wrapper.get('input').setValue('Custom');
        await wrapper.findAll('[role="radio"]')[1]!.trigger('click');
        expect(wrapper.get('input').element.value).toBe('');
        await wrapper.get('button[data-slot="ask-user-continue"]').trigger('click');
        expect(wrapper.emitted('complete')?.[0]?.[0]).toMatchObject({
            auth: { selectedIds: ['jwt'] },
        });
        expect(
            (wrapper.emitted('complete')?.[0]?.[0] as Record<string, { otherText?: string }>).auth
                ?.otherText
        ).toBeUndefined();
    });

    it('user given a typed answer when confirming with Control Enter then submits it once', async () => {
        const wrapper = mountQuestion();
        const input = wrapper.get('input');
        await input.setValue('Use a trusted provider');
        await input.trigger('keydown', { key: 'Enter', ctrlKey: true });
        expect(wrapper.emitted('complete')).toHaveLength(1);
    });

    it('user given a focused option when pressing Enter to choose and Enter again then confirms the selected answer once', async () => {
        const wrapper = mountQuestion();
        const option = wrapper.findAll('[role="radio"]')[1]!;
        await option.trigger('keydown', { key: 'Enter' });
        expect(option.attributes('aria-checked')).toBe('true');
        expect(wrapper.emitted('complete')).toBeUndefined();
        await option.trigger('keydown', { key: 'Enter' });
        expect(wrapper.emitted('complete')).toHaveLength(1);
        expect(wrapper.emitted('complete')?.[0]?.[0]).toMatchObject({
            auth: { selectedIds: ['jwt'] },
        });
    });

    it('user given a selected answer when pressing Enter from the panel then confirms without a modifier', async () => {
        const wrapper = mountQuestion();
        await wrapper.findAll('[role="radio"]')[1]!.trigger('click');
        await wrapper.get('.ask-user-questions-root').trigger('keydown', { key: 'Enter' });
        expect(wrapper.emitted('complete')).toHaveLength(1);
    });

    it('user given a selected answer when Enter repeats or belongs to composition then does not confirm it', async () => {
        const wrapper = mountQuestion();
        const option = wrapper.findAll('[role="radio"]')[1]!;
        await option.trigger('click');
        await option.trigger('keydown', { key: 'Enter', repeat: true });
        await option.trigger('keydown', { key: 'Enter', isComposing: true });
        expect(wrapper.emitted('complete')).toBeUndefined();
    });

    it('user given an unfinished IME answer when pressing Enter then keeps editing', async () => {
        const wrapper = mountQuestion();
        const input = wrapper.get('input');
        await input.setValue('自定义');
        press('Enter', input.element, { isComposing: true });
        await wrapper.vm.$nextTick();
        expect(wrapper.emitted('complete')).toBeUndefined();
    });
});
