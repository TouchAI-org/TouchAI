import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDefaultSearchKeybindings } from '@/config/searchKeybindings';
import { t } from '@/i18n';
import ConversationToolbar from '@/views/SearchView/components/ConversationPanel/components/ConversationToolbar.vue';

/**
 * The toolbar floats over the conversation. Its buttons must not start a window drag, and a
 * disabled toolbar must swallow its actions rather than half-apply them.
 */
const startDraggingMock = vi.fn();

function mountToolbar(props = {}) {
    return mount(ConversationToolbar, {
        props: {
            startDragging: startDraggingMock,
            isPinned: false,
            keepVisibleOnBlur: false,
            historyOpen: false,
            ...props,
        },
        global: {
            stubs: {
                AppIcon: { props: ['name'], template: '<i :data-icon="name" />' },
            },
        },
    });
}

function buttonByLabel(wrapper: ReturnType<typeof mountToolbar>, label: Parameters<typeof t>[0]) {
    return wrapper.get(`button[aria-label="${t(label)}"]`);
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
        'ResizeObserver',
        class {
            observe() {}
            disconnect() {}
        }
    );
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('user uses the conversation toolbar', () => {
    it('user given an image preview still preparing sees window controls keep their original appearance until the preview can host them', async () => {
        const wrapper = mountToolbar();
        const labels = [
            'conversation.toolbar.maximizeWindow',
            'conversation.toolbar.pinWindow',
        ] as const;
        const appearance = labels.map((label) => buttonByLabel(wrapper, label).classes());

        await wrapper.setProps({ previewOpen: true });

        for (const [index, label] of labels.entries()) {
            expect(buttonByLabel(wrapper, label).classes()).toEqual(appearance[index]);
        }
        wrapper.unmount();
    });

    it('user given changed keybindings when inspecting toolbar hints then sees current bindings and no hint for an unbound action', async () => {
        const keybindings = createDefaultSearchKeybindings();
        keybindings['search.session.new'] = 'Mod+Shift+N';
        keybindings['search.history.open'] = null;
        const wrapper = mountToolbar({ keybindings });

        expect(
            buttonByLabel(wrapper, 'conversation.toolbar.newSession')
                .findAll('kbd')
                .map((key) => key.text())
        ).toEqual(['Ctrl', 'Shift', 'N']);
        expect(buttonByLabel(wrapper, 'conversation.toolbar.openHistory').text()).toBe('');
        await wrapper.setProps({
            keybindings: { ...keybindings, 'search.session.new': 'Alt+N' },
        });
        expect(
            buttonByLabel(wrapper, 'conversation.toolbar.newSession')
                .findAll('kbd')
                .map((key) => key.text())
        ).toEqual(['Alt', 'N']);
        wrapper.unmount();
    });

    it('user given an idle toolbar when holding Ctrl then no action runs and ordinary button clicks still work', async () => {
        const wrapper = mountToolbar();
        const event = new KeyboardEvent('keydown', {
            key: 'Control',
            ctrlKey: true,
            cancelable: true,
        });
        window.dispatchEvent(event);
        await wrapper.vm.$nextTick();
        expect(event.defaultPrevented).toBe(false);
        expect(wrapper.emitted('newSession')).toBeUndefined();
        expect(wrapper.emitted('pinChange')).toBeUndefined();
        await buttonByLabel(wrapper, 'conversation.toolbar.newSession').trigger('click');
        expect(wrapper.emitted('newSession')).toHaveLength(1);
        window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Control' }));
        wrapper.unmount();
    });

    it('user given a keep-visible shortcut when holding Ctrl then sees its hint on the existing lock button', async () => {
        vi.useFakeTimers();
        const wrapper = mountToolbar();
        const lock = buttonByLabel(wrapper, 'conversation.toolbar.keepVisibleOnBlur');

        window.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Control', ctrlKey: true, bubbles: true })
        );
        await vi.advanceTimersByTimeAsync(300);
        await wrapper.vm.$nextTick();

        expect(lock.findAll('[data-slot="shortcut-label"] kbd').map((key) => key.text())).toEqual([
            'Ctrl',
            'L',
        ]);
        window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Control', bubbles: true }));
        wrapper.unmount();
    });

    it('user clicks new session and the action is reported', async () => {
        const wrapper = mountToolbar();

        await buttonByLabel(wrapper, 'conversation.toolbar.newSession').trigger('click');

        expect(wrapper.emitted('newSession')).toHaveLength(1);
        wrapper.unmount();
    });

    it('user given blur persistence disabled when clicking the lock then requests keeping the window visible', async () => {
        const wrapper = mountToolbar();

        await buttonByLabel(wrapper, 'conversation.toolbar.keepVisibleOnBlur').trigger('click');

        expect(wrapper.emitted('keepVisibleOnBlurChange')).toEqual([[true]]);
        expect(
            buttonByLabel(wrapper, 'conversation.toolbar.keepVisibleOnBlur').attributes(
                'aria-pressed'
            )
        ).toBe('false');

        wrapper.unmount();
    });

    it('user given blur persistence enabled when clicking the lock then requests restoring blur hiding', async () => {
        const wrapper = mountToolbar({ keepVisibleOnBlur: true });

        await buttonByLabel(wrapper, 'conversation.toolbar.keepVisibleOnBlur').trigger('click');

        expect(wrapper.emitted('keepVisibleOnBlurChange')).toEqual([[false]]);
        expect(
            buttonByLabel(wrapper, 'conversation.toolbar.keepVisibleOnBlur').attributes(
                'aria-pressed'
            )
        ).toBe('true');

        wrapper.unmount();
    });

    it('user clicks new session on a disabled toolbar and nothing happens', async () => {
        const wrapper = mountToolbar({ disabled: true });

        await buttonByLabel(wrapper, 'conversation.toolbar.newSession').trigger('click');

        // A disabled toolbar must not act at all, not act and then look disabled.
        expect(wrapper.emitted('newSession')).toBeUndefined();
        wrapper.unmount();
    });

    it('user opens the history and the new open state is reported', async () => {
        const wrapper = mountToolbar({ historyOpen: false });

        await buttonByLabel(wrapper, 'conversation.toolbar.openHistory').trigger('click');

        const events = wrapper.emitted('historyOpenChange')!;
        expect(events[0]![0]).toMatchObject({ open: true });
        wrapper.unmount();
    });

    it('user closes an open history and the new open state is reported', async () => {
        const wrapper = mountToolbar({ historyOpen: true });

        await buttonByLabel(wrapper, 'conversation.toolbar.openHistory').trigger('click');

        expect(wrapper.emitted('historyOpenChange')![0]![0]).toMatchObject({ open: false });
        wrapper.unmount();
    });

    it('user hovers the history button and the prefetch is requested once', async () => {
        const wrapper = mountToolbar();

        await buttonByLabel(wrapper, 'conversation.toolbar.openHistory').trigger('mouseenter');

        expect(wrapper.emitted('historyPrefetch')).toHaveLength(1);
        wrapper.unmount();
    });

    it('user hovers a disabled toolbar and no prefetch is requested', async () => {
        const wrapper = mountToolbar({ disabled: true });

        await buttonByLabel(wrapper, 'conversation.toolbar.openHistory').trigger('mouseenter');

        expect(wrapper.emitted('historyPrefetch')).toBeUndefined();
        wrapper.unmount();
    });

    it('user drags the empty part of the toolbar and the window moves', async () => {
        const wrapper = mountToolbar();

        const overlay = wrapper.find('div.toolbar-fade-overlay').element;
        overlay.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
        await wrapper.vm.$nextTick();

        expect(wrapper.emitted('dragStart')).toHaveLength(1);
        expect(startDraggingMock).toHaveBeenCalled();
        wrapper.unmount();
    });

    it('user drags from a button and the window does not move', async () => {
        const wrapper = mountToolbar();
        const button = buttonByLabel(wrapper, 'conversation.toolbar.newSession').element;

        // The buttons stop the event themselves; this checks the toolbar's own guard too.
        const event = new MouseEvent('mousedown', { button: 0, bubbles: true });
        Object.defineProperty(event, 'target', { value: button });
        wrapper.find('div.toolbar-fade-overlay').element.dispatchEvent(event);
        await wrapper.vm.$nextTick();

        expect(wrapper.emitted('dragStart')).toBeUndefined();
        expect(startDraggingMock).not.toHaveBeenCalled();
        wrapper.unmount();
    });

    it('user presses a non-left button on the toolbar and the window does not move', async () => {
        const wrapper = mountToolbar();

        const overlay = wrapper.find('div.toolbar-fade-overlay').element;
        overlay.dispatchEvent(new MouseEvent('mousedown', { button: 2, bubbles: true }));
        await wrapper.vm.$nextTick();

        expect(startDraggingMock).not.toHaveBeenCalled();
        wrapper.unmount();
    });

    it('user scrolls over the toolbar and the delta is reported', async () => {
        const wrapper = mountToolbar();

        await wrapper.find('div.toolbar-fade-overlay').trigger('wheel', { deltaY: 42 });

        expect(wrapper.emitted('wheel')).toEqual([[42]]);
        wrapper.unmount();
    });

    it('user gets every toolbar button labelled for assistive technology', () => {
        const wrapper = mountToolbar();

        const buttons = wrapper.findAll('button');
        expect(buttons.length).toBeGreaterThanOrEqual(3);
        for (const button of buttons) {
            expect(button.attributes('aria-label')).toBeTruthy();
        }
        wrapper.unmount();
    });

    it('user gets the history anchor exposed so a popover can attach to it', () => {
        const wrapper = mountToolbar();

        const anchor = (
            wrapper.vm as unknown as { getHistoryAnchor: () => HTMLElement | null }
        ).getHistoryAnchor();

        expect(anchor).toBeTruthy();
        expect(anchor!.hasAttribute('data-history-trigger')).toBe(true);
        wrapper.unmount();
    });

    it('user given an enlarged image keeps conversation actions mounted but inactive behind the preview', async () => {
        const wrapper = mountToolbar({ previewOpen: true });

        expect(
            wrapper.find(`button[aria-label="${t('conversation.toolbar.newSession')}"]`).exists()
        ).toBe(true);
        expect(
            wrapper.find(`button[aria-label="${t('conversation.toolbar.openHistory')}"]`).exists()
        ).toBe(true);

        await buttonByLabel(wrapper, 'conversation.toolbar.newSession').trigger('click');
        expect(wrapper.emitted('newSession')).toBeUndefined();

        await buttonByLabel(wrapper, 'conversation.toolbar.openHistory').trigger('click');
        expect(wrapper.emitted('historyOpenChange')).toBeUndefined();

        await buttonByLabel(wrapper, 'conversation.toolbar.maximizeWindow').trigger('click');
        expect(wrapper.emitted('maximizeToggle')).toHaveLength(1);

        await buttonByLabel(wrapper, 'conversation.toolbar.pinWindow').trigger('click');
        expect(wrapper.emitted('pinChange')).toEqual([[true]]);
        wrapper.unmount();
    });
});
