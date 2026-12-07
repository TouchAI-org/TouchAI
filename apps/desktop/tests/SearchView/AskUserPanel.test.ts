import { enableAutoUnmount, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import { setLocale } from '@/i18n';
import type { AskUserQuestion } from '@/modules/tools';
import { useAskUserStore } from '@/stores/askUser';
import AskUserPanel from '@/views/SearchView/components/AskUser/AskUserPanel.vue';

enableAutoUnmount(afterEach);

function createApprovalPayload(callId: string, overrides: Record<string, unknown> = {}) {
    return {
        callId,
        title: 'Run shell command',
        command: 'rm -rf build',
        approveLabel: 'Run',
        rejectLabel: 'Cancel',
        ...overrides,
    } as never;
}

const question = {
    question: 'Which environment should be deployed?',
    options: [{ label: 'Staging' }, { label: 'Production' }],
} as AskUserQuestion;

async function settle() {
    await nextTick();
    await nextTick();
    await nextTick();
}

/**
 * jsdom has no layout engine, so the panel's height observer has to be stubbed.
 * Height animation is not what these tests are about.
 */
function stubLayoutObservers() {
    vi.stubGlobal(
        'ResizeObserver',
        class {
            observe = vi.fn();
            unobserve = vi.fn();
            disconnect = vi.fn();
        }
    );
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
        callback(0);
        return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('when a tool needs the user to approve a command', () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        setLocale('en-US');
        stubLayoutObservers();
    });

    afterEach(() => {
        vi.useRealTimers();
        document.body.innerHTML = '';
    });

    it('user sees the command preview and both choices', async () => {
        const store = useAskUserStore();
        store.enqueueApproval(createApprovalPayload('call-1'), vi.fn());

        const wrapper = mount(AskUserPanel, { attachTo: document.body });
        await settle();

        expect(wrapper.text()).toContain('Run shell command');
        expect(wrapper.text()).toContain('rm -rf build');
        expect(wrapper.text()).toContain('Run');
        expect(wrapper.text()).toContain('Cancel');
        expect(wrapper.find('[role="listbox"]').exists()).toBe(false);
        expect(wrapper.findAll('button').map((button) => button.text())).toEqual([
            'Cancel Esc',
            'Run',
        ]);

        wrapper.unmount();
    });

    it('user given a pending approval when time passes and the panel reopens then sees elapsed waiting time without approving', async () => {
        vi.useFakeTimers();
        const store = useAskUserStore();
        const resolve = vi.fn();
        store.enqueueApproval(createApprovalPayload('waiting'), resolve);

        const wrapper = mount(AskUserPanel, { attachTo: document.body });
        await settle();
        expect(wrapper.get('[role="timer"]').text()).toBe('Waiting 0s');
        vi.advanceTimersByTime(65_000);
        await settle();
        expect(wrapper.get('[role="timer"]').text()).toBe('Waiting 1m 5s');
        expect(resolve).not.toHaveBeenCalled();

        wrapper.unmount();
        vi.advanceTimersByTime(10_000);
        const reopened = mount(AskUserPanel);
        await settle();
        expect(reopened.get('[role="timer"]').text()).toBe('Waiting 1m 15s');
        expect(store.hasPending).toBe(true);
        expect(resolve).not.toHaveBeenCalled();
        reopened.unmount();
    });

    it('user given sequential approvals when cancelling the first then sees the next request own waiting duration', async () => {
        vi.useFakeTimers();
        const store = useAskUserStore();
        const first = vi.fn();
        const second = vi.fn();
        store.enqueueApproval(createApprovalPayload('first-wait'), first);
        const wrapper = mount(AskUserPanel);
        await settle();
        vi.advanceTimersByTime(30_000);
        store.enqueueApproval(createApprovalPayload('second-wait'), second);
        vi.advanceTimersByTime(5000);
        await settle();
        expect(wrapper.get('[role="timer"]').text()).toBe('Waiting 35s');

        await wrapper.get('button[data-action="reject"]').trigger('click');
        await settle();
        expect(wrapper.get('[role="timer"]').text()).toBe('Waiting 5s');
        expect(first).toHaveBeenCalledWith(false);
        expect(second).not.toHaveBeenCalled();
        wrapper.unmount();
    });

    it('user given a hidden approval when returning then sees the complete waiting time immediately', async () => {
        vi.useFakeTimers();
        const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
        const store = useAskUserStore();
        const resolve = vi.fn();
        store.enqueueApproval(createApprovalPayload('hidden-wait'), resolve);
        const wrapper = mount(AskUserPanel);
        try {
            await settle();
            visibility.mockReturnValue('hidden');
            document.dispatchEvent(new Event('visibilitychange'));
            await settle();
            vi.advanceTimersByTime(90_000);
            visibility.mockReturnValue('visible');
            document.dispatchEvent(new Event('visibilitychange'));
            await settle();
            expect(wrapper.get('[role="timer"]').text()).toBe('Waiting 1m 30s');
            expect(resolve).not.toHaveBeenCalled();
        } finally {
            wrapper.unmount();
            visibility.mockRestore();
        }
    });

    it('user cannot approve the command during the arming delay, only afterwards', async () => {
        vi.useFakeTimers();
        const store = useAskUserStore();
        const resolve = vi.fn();
        store.enqueueApproval(
            createApprovalPayload('call-1', { keyboardApproveDelayMs: 450 }),
            resolve
        );

        const wrapper = mount(AskUserPanel);
        await settle();

        // A stray click in the first moments must not run the command.
        await wrapper.get('button[data-action="approve"]').trigger('click');
        await settle();
        expect(resolve).not.toHaveBeenCalled();
        expect(store.hasPending).toBe(true);

        vi.advanceTimersByTime(450);
        await settle();

        await wrapper.get('button[data-action="approve"]').trigger('click');
        await settle();
        expect(resolve).toHaveBeenCalledWith(true);

        wrapper.unmount();
    });

    it.each(['true', 'false'])(
        'user given an approval with composer empty=%s when pressing Enter then approves after the arming delay without moving focus',
        async (empty) => {
            vi.useFakeTimers();
            const store = useAskUserStore();
            const resolve = vi.fn();
            const composer = document.createElement('div');
            composer.setAttribute('contenteditable', 'true');
            composer.dataset.composerEmpty = empty;
            composer.tabIndex = 0;
            document.body.appendChild(composer);
            composer.focus();
            store.enqueueApproval(
                createApprovalPayload('focused-approval', { keyboardApproveDelayMs: 450 }),
                resolve
            );

            const wrapper = mount(AskUserPanel, { attachTo: document.body });
            await settle();
            expect(wrapper.find('[role="alertdialog"]').exists()).toBe(true);
            expect(document.activeElement).toBe(composer);

            const earlyEnter = new KeyboardEvent('keydown', {
                key: 'Enter',
                bubbles: true,
                cancelable: true,
            });
            composer.dispatchEvent(earlyEnter);
            expect(resolve).not.toHaveBeenCalled();
            expect(earlyEnter.defaultPrevented).toBe(true);

            vi.advanceTimersByTime(450);
            await settle();
            composer.dispatchEvent(
                new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
            );
            expect(resolve).toHaveBeenCalledWith(true);

            wrapper.unmount();
        }
    );

    it.each([{ isComposing: true }, { keyCode: 229 }, { repeat: true }, { shiftKey: true }])(
        'user given an armed approval when composer Enter carries %j then keeps the request pending until a plain press',
        async (modifiers) => {
            const store = useAskUserStore();
            const resolve = vi.fn();
            const composer = document.createElement('div');
            composer.setAttribute('contenteditable', 'true');
            composer.dataset.composerEmpty = 'false';
            composer.tabIndex = 0;
            document.body.append(composer);
            composer.focus();
            store.enqueueApproval(
                createApprovalPayload('composition-approval', { keyboardApproveDelayMs: 0 }),
                resolve
            );
            const wrapper = mount(AskUserPanel, { attachTo: document.body });
            try {
                await settle();
                composer.dispatchEvent(
                    new KeyboardEvent('keydown', {
                        key: 'Enter',
                        bubbles: true,
                        cancelable: true,
                        ...modifiers,
                    })
                );
                expect(resolve).not.toHaveBeenCalled();
                expect(store.hasPending).toBe(true);
                expect(document.activeElement).toBe(composer);
                composer.dispatchEvent(
                    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
                );
                expect(resolve).toHaveBeenCalledWith(true);
            } finally {
                wrapper.unmount();
            }
        }
    );

    it.each(['input', 'textarea', 'div'])(
        'user given an unrelated %s editor when pressing Enter then edits locally without approving a command',
        async (tag) => {
            const store = useAskUserStore();
            const resolve = vi.fn();
            const editor = document.createElement(tag);
            if (tag === 'div') editor.setAttribute('contenteditable', 'true');
            editor.tabIndex = 0;
            document.body.append(editor);
            editor.focus();
            store.enqueueApproval(
                createApprovalPayload('unrelated-editor', { keyboardApproveDelayMs: 0 }),
                resolve
            );
            const wrapper = mount(AskUserPanel, { attachTo: document.body });
            try {
                await settle();
                const event = new KeyboardEvent('keydown', {
                    key: 'Enter',
                    bubbles: true,
                    cancelable: true,
                });
                editor.dispatchEvent(event);
                expect(event.defaultPrevented).toBe(false);
                expect(resolve).not.toHaveBeenCalled();
                expect(document.activeElement).toBe(editor);
            } finally {
                wrapper.unmount();
            }
        }
    );

    it('user presses Enter on an unrelated focused control then the approval leaves its native activation untouched', async () => {
        const store = useAskUserStore();
        const resolve = vi.fn();
        const button = document.createElement('button');
        document.body.appendChild(button);
        button.focus();
        store.enqueueApproval(
            createApprovalPayload('outside-control', { keyboardApproveDelayMs: 0 }),
            resolve
        );

        const wrapper = mount(AskUserPanel, { attachTo: document.body });
        await settle();

        const event = new KeyboardEvent('keydown', {
            key: 'Enter',
            bubbles: true,
            cancelable: true,
        });
        button.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(false);
        expect(resolve).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(button);

        wrapper.unmount();
    });

    it('user gets the command run when choosing to approve it', async () => {
        const store = useAskUserStore();
        const resolve = vi.fn();
        store.enqueueApproval(
            createApprovalPayload('call-1', { keyboardApproveDelayMs: 0 }),
            resolve
        );

        const wrapper = mount(AskUserPanel);
        await settle();

        await wrapper.get('button[data-action="approve"]').trigger('click');
        await settle();

        expect(resolve).toHaveBeenCalledWith(true);
        expect(store.hasPending).toBe(false);

        wrapper.unmount();
    });

    it('user gets the command stopped when choosing to reject it', async () => {
        const store = useAskUserStore();
        const resolve = vi.fn();
        store.enqueueApproval(
            createApprovalPayload('call-1', { keyboardApproveDelayMs: 0 }),
            resolve
        );

        const wrapper = mount(AskUserPanel);
        await settle();

        await wrapper.get('button[data-action="reject"]').trigger('click');
        await settle();

        expect(resolve).toHaveBeenCalledWith(false);

        wrapper.unmount();
    });

    it('user gets the command stopped when pressing Escape on the panel', async () => {
        const store = useAskUserStore();
        const resolve = vi.fn();
        store.enqueueApproval(
            createApprovalPayload('call-1', { keyboardApproveDelayMs: 0 }),
            resolve
        );

        const wrapper = mount(AskUserPanel, { attachTo: document.body });
        await settle();

        await wrapper.get('[role="alertdialog"]').trigger('keydown', { key: 'Escape' });
        await settle();

        expect(resolve).toHaveBeenCalledWith(false);

        wrapper.unmount();
    });

    it('user given a new approval when pressing Enter before arming then waits and can approve after the delay', async () => {
        vi.useFakeTimers();
        const store = useAskUserStore();
        const resolve = vi.fn();
        store.enqueueApproval(
            createApprovalPayload('keyboard', { keyboardApproveDelayMs: 450 }),
            resolve
        );
        const wrapper = mount(AskUserPanel, { attachTo: document.body });
        await settle();
        const dialog = wrapper.get('[role="alertdialog"]');
        await dialog.trigger('keydown', { key: 'Enter' });
        expect(resolve).not.toHaveBeenCalled();
        vi.advanceTimersByTime(450);
        await settle();
        await dialog.trigger('keydown', { key: 'Enter', repeat: true });
        expect(resolve).not.toHaveBeenCalled();
        await dialog.trigger('keydown', { key: 'Enter' });
        expect(resolve).toHaveBeenCalledWith(true);
        wrapper.unmount();
    });

    it('user given two approvals when holding Enter after the first then does not approve the next command', async () => {
        const store = useAskUserStore();
        const first = vi.fn();
        const second = vi.fn();
        store.enqueueApproval(createApprovalPayload('first', { keyboardApproveDelayMs: 0 }), first);
        store.enqueueApproval(
            createApprovalPayload('second', { keyboardApproveDelayMs: 0 }),
            second
        );
        const wrapper = mount(AskUserPanel, { attachTo: document.body });
        await settle();
        await wrapper.get('[role="alertdialog"]').trigger('keydown', { key: 'Enter' });
        await settle();
        await wrapper
            .get('[role="alertdialog"]')
            .trigger('keydown', { key: 'Enter', repeat: true });
        expect(first).toHaveBeenCalledWith(true);
        expect(second).not.toHaveBeenCalled();
        await wrapper.get('[role="alertdialog"]').trigger('keydown', { key: 'Escape' });
        expect(second).toHaveBeenCalledWith(false);
        wrapper.unmount();
    });
});

describe('when the app needs the user to confirm an action', () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        setLocale('en-US');
        stubLayoutObservers();
    });

    afterEach(() => {
        document.body.innerHTML = '';
    });

    it('user sees the confirmation message and both choices', async () => {
        const store = useAskUserStore();
        store.enqueueConfirm(
            { title: 'Delete conversation', message: 'This cannot be undone.' },
            vi.fn()
        );

        const wrapper = mount(AskUserPanel);
        await settle();

        expect(wrapper.text()).toContain('Delete conversation');
        expect(wrapper.text()).toContain('This cannot be undone.');
        expect(wrapper.text()).toContain('Confirm');
        expect(wrapper.text()).toContain('Cancel');

        wrapper.unmount();
    });

    it('user gets the action confirmed when choosing the confirm option', async () => {
        const store = useAskUserStore();
        const resolve = vi.fn();
        store.enqueueConfirm({ message: 'Delete conversation?' }, resolve);

        const wrapper = mount(AskUserPanel);
        await settle();

        await wrapper.findAll('[data-proximity-index]')[0]!.trigger('click');
        await settle();

        expect(resolve).toHaveBeenCalledWith(true);

        wrapper.unmount();
    });

    it('user gets the action dropped when choosing cancel', async () => {
        const store = useAskUserStore();
        const resolve = vi.fn();
        store.enqueueConfirm({ message: 'Delete conversation?' }, resolve);

        const wrapper = mount(AskUserPanel);
        await settle();

        await wrapper.findAll('[data-proximity-index]')[1]!.trigger('click');
        await settle();

        expect(resolve).toHaveBeenCalledWith(false);

        wrapper.unmount();
    });
});

describe('when the assistant asks the user to choose between options', () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        setLocale('en-US');
        stubLayoutObservers();
    });

    afterEach(() => {
        document.body.innerHTML = '';
    });

    it('user sees the question text and every option', async () => {
        const store = useAskUserStore();
        store.enqueueQuestion([question], vi.fn());

        const wrapper = mount(AskUserPanel);
        await settle();

        expect(wrapper.text()).toContain('Which environment should be deployed?');
        expect(wrapper.text()).toContain('Staging');
        expect(wrapper.text()).toContain('Production');

        wrapper.unmount();
    });

    it('user gets the picked option label reported back to the assistant', async () => {
        const store = useAskUserStore();
        const resolve = vi.fn();
        store.enqueueQuestion([question], resolve);

        const wrapper = mount(AskUserPanel);
        await settle();

        await wrapper.findAll('[data-proximity-index]')[1]!.trigger('click');
        await wrapper.get('[data-slot="ask-user-continue"]').trigger('click');
        await settle();

        expect(resolve).toHaveBeenCalledWith([
            {
                questionIndex: 0,
                selectedLabels: ['Production'],
                otherText: undefined,
                skipped: false,
            },
        ]);

        wrapper.unmount();
    });

    it('user given a final question when pressing Escape then reports that question as skipped', async () => {
        const store = useAskUserStore();
        const resolve = vi.fn();
        store.enqueueQuestion([question], resolve);

        const wrapper = mount(AskUserPanel);
        await settle();

        await wrapper.get('.ask-user-questions-root').trigger('keydown', { key: 'Escape' });
        await settle();

        expect(resolve).toHaveBeenCalledWith([
            { questionIndex: 0, selectedLabels: [], skipped: true },
        ]);

        wrapper.unmount();
    });
});

describe('when the user is asked several questions in a row', () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        setLocale('en-US');
        stubLayoutObservers();
    });

    afterEach(() => {
        document.body.innerHTML = '';
    });

    it('user gets every answer reported, with the skipped one marked as skipped', async () => {
        const store = useAskUserStore();
        const resolve = vi.fn();
        store.enqueueQuestion(
            [
                question,
                {
                    question: 'Should the deploy be announced?',
                    options: [{ label: 'Yes' }, { label: 'No' }],
                } as AskUserQuestion,
            ],
            resolve
        );

        const wrapper = mount(AskUserPanel);
        await settle();

        expect(wrapper.text()).toContain('1 / 2');

        // Confirm the first answer before moving to the next question.
        await wrapper.findAll('[data-proximity-index]')[0]!.trigger('click');
        await wrapper.get('[data-slot="ask-user-continue"]').trigger('click');
        await settle();

        expect(wrapper.text()).toContain('Should the deploy be announced?');
        expect(wrapper.text()).toContain('2 / 2');

        // Skip the second question.
        const skipButton = wrapper
            .findAll('button')
            .find((button) => button.text().startsWith('Skip'));
        expect(skipButton).toBeDefined();
        await skipButton!.trigger('click');
        await settle();

        expect(resolve).toHaveBeenCalledWith([
            {
                questionIndex: 0,
                selectedLabels: ['Staging'],
                otherText: undefined,
                skipped: false,
            },
            {
                questionIndex: 1,
                selectedLabels: [],
                skipped: true,
            },
        ]);

        wrapper.unmount();
    });
});

describe('when a question request arrives without any question', () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        setLocale('en-US');
        stubLayoutObservers();
    });

    afterEach(() => {
        document.body.innerHTML = '';
    });

    it('user does not see an empty bordered panel above the input', async () => {
        const store = useAskUserStore();
        store.enqueueQuestion([], vi.fn());

        const wrapper = mount(AskUserPanel);
        await settle();

        expect(wrapper.find('.ask-user-questions-root').exists()).toBe(false);
        expect(wrapper.text()).toBe('');

        wrapper.unmount();
    });
});
