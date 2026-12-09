import { mount } from '@vue/test-utils';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { t } from '@/i18n';
import AskUserQuestions from '@/views/SearchView/components/AskUser/AskUserQuestions.vue';

type AskUserQuestion = InstanceType<typeof AskUserQuestions>['$props']['questions'][number];

/**
 * The panel asks the model's questions one at a time and reports answers upward. The
 * behavior worth pinning down is what the user can do: pick a single option and move on,
 * toggle several, skip when allowed, and finish on the last question.
 */
beforeAll(() => {
    vi.stubGlobal(
        'ResizeObserver',
        class {
            observe() {}
            unobserve() {}
            disconnect() {}
        }
    );
});

const singleQuestion = [
    {
        id: 'q1',
        title: 'Pick one',
        options: [
            { id: 'a', title: 'Option A' },
            { id: 'b', title: 'Option B' },
            { id: 'c', title: 'Option C', disabled: true },
        ],
        allowOther: false,
    },
];

const twoQuestions = [
    {
        id: 'q1',
        title: 'First question',
        options: [
            { id: 'a', title: 'Option A' },
            { id: 'b', title: 'Option B' },
        ],
        allowOther: false,
    },
    {
        id: 'q2',
        title: 'Second question',
        options: [
            { id: 'x', title: 'Option X' },
            { id: 'y', title: 'Option Y' },
        ],
        allowOther: false,
    },
];

function mountQuestions(questions: AskUserQuestion[], overrides: Record<string, unknown> = {}) {
    return mount(AskUserQuestions, {
        props: { questions, ...overrides },
        attachTo: document.body,
    });
}

function latestAnswers(wrapper: ReturnType<typeof mountQuestions>) {
    const emitted = wrapper.emitted('update:answers');
    return emitted?.[emitted.length - 1]?.[0] as
        | Record<string, { selectedIds: string[]; skipped?: boolean }>
        | undefined;
}

describe('user answers a question that takes one option', () => {
    it('user gets the picked option recorded', async () => {
        const wrapper = mountQuestions(singleQuestion);

        await wrapper.findAll('[role="radio"]')[1]!.trigger('click');

        expect(latestAnswers(wrapper)?.q1?.selectedIds).toEqual(['b']);

        wrapper.unmount();
    });

    it('user gets a disabled option ignored', async () => {
        const wrapper = mountQuestions(singleQuestion);

        await wrapper.findAll('[role="radio"]')[2]!.trigger('click');

        // Nothing was answered, so no update was reported at all.
        expect(wrapper.emitted('update:answers')).toBeUndefined();

        wrapper.unmount();
    });

    it('user gets sent to the next question after choosing and confirming the first answer', async () => {
        const wrapper = mountQuestions(twoQuestions);

        await wrapper.findAll('[role="radio"]')[0]!.trigger('click');
        await wrapper.get('[data-slot="ask-user-continue"]').trigger('click');

        const emitted = wrapper.emitted('update:currentIndex')!;
        expect(emitted[emitted.length - 1]?.[0]).toBe(1);

        wrapper.unmount();
    });

    it('user gets the answers completed after confirming the last question', async () => {
        const wrapper = mountQuestions(twoQuestions, { currentIndex: 1 });

        await wrapper.findAll('[role="radio"]')[0]!.trigger('click');
        await wrapper.get('[data-slot="ask-user-continue"]').trigger('click');

        const completed = wrapper.emitted('complete');
        expect(completed).toBeTruthy();
        const snapshot = completed![0]![0] as Record<string, { selectedIds: string[] }>;
        expect(snapshot.q2?.selectedIds).toEqual(['x']);

        wrapper.unmount();
    });
});

describe('user answers a question that takes several options', () => {
    const multi = [
        {
            id: 'q1',
            title: 'Pick any',
            multiSelect: true,
            options: [
                { id: 'a', title: 'Option A' },
                { id: 'b', title: 'Option B' },
            ],
            allowOther: false,
        },
    ];

    it('user gets each toggled option added to the answer', async () => {
        const wrapper = mountQuestions(multi);

        await wrapper.findAll('[role="checkbox"]')[0]!.trigger('click');
        await wrapper.findAll('[role="checkbox"]')[1]!.trigger('click');

        expect(latestAnswers(wrapper)?.q1?.selectedIds).toEqual(['a', 'b']);

        wrapper.unmount();
    });

    it('user gets an option removed when toggling it off again', async () => {
        const wrapper = mountQuestions(multi);

        await wrapper.findAll('[role="checkbox"]')[0]!.trigger('click');
        await wrapper.findAll('[role="checkbox"]')[0]!.trigger('click');

        expect(latestAnswers(wrapper)?.q1?.selectedIds).toEqual([]);

        wrapper.unmount();
    });
});

describe('user skips a question they do not want to answer', () => {
    it('user gets the question reported as skipped', async () => {
        const wrapper = mountQuestions(twoQuestions);

        const skipLabel = t('askUser.questions.skip');
        const skip = wrapper.findAll('button').find((button) => button.text().includes(skipLabel));
        expect(skip).toBeTruthy();
        await skip!.trigger('click');

        expect(wrapper.emitted('skip')).toBeTruthy();

        wrapper.unmount();
    });

    it('user gets no skip action when the question forbids it', () => {
        const wrapper = mountQuestions([{ ...twoQuestions[0]!, skippable: false }]);

        const skip = wrapper.findAll('button').find((button) => /skip/i.test(button.text()));
        expect(skip).toBeUndefined();

        wrapper.unmount();
    });
});

describe('user uses Escape for the displayed skip action', () => {
    it('user given a skippable question when pressing Escape then skips only that question and continues the request', async () => {
        const wrapper = mountQuestions(twoQuestions);

        await wrapper.find('.ask-user-questions-root').trigger('keydown', { key: 'Escape' });

        expect(wrapper.emitted('skip')).toEqual([['q1', 0]]);
        expect(wrapper.get('h3').text()).toBe('Second question');
        expect(wrapper.emitted('cancel')).toBeUndefined();
        expect(wrapper.emitted('complete')).toBeUndefined();

        wrapper.unmount();
    });

    it('user given several questions when holding Escape then does not skip the next question as well', async () => {
        const wrapper = mountQuestions(twoQuestions);
        const root = wrapper.get('.ask-user-questions-root');
        await root.trigger('keydown', { key: 'Escape' });
        await root.trigger('keydown', { key: 'Escape', repeat: true });

        expect(wrapper.emitted('skip')).toHaveLength(1);
        expect(wrapper.get('h3').text()).toBe('Second question');
        expect(wrapper.emitted('complete')).toBeUndefined();

        wrapper.unmount();
    });

    it('user given an active IME composition when pressing Escape then keeps the current question', async () => {
        const wrapper = mountQuestions([{ ...twoQuestions[0]!, allowOther: true }]);
        await wrapper.get('input').trigger('keydown', { key: 'Escape', isComposing: true });

        expect(wrapper.emitted('skip')).toBeUndefined();
        expect(wrapper.emitted('cancel')).toBeUndefined();
        expect(wrapper.emitted('complete')).toBeUndefined();

        wrapper.unmount();
    });

    it('user given a mandatory confirmation when pressing Escape then cancels instead of submitting a skipped answer', async () => {
        const wrapper = mountQuestions([{ ...twoQuestions[0]!, skippable: false }], {
            submitOnSelect: true,
        });
        await wrapper.get('.ask-user-questions-root').trigger('keydown', { key: 'Escape' });

        expect(wrapper.emitted('cancel')).toBeTruthy();
        expect(wrapper.emitted('skip')).toBeUndefined();

        wrapper.unmount();
    });
});
