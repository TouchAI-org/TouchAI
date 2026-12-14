import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import SessionHistoryPopover from '@/views/SearchView/components/SessionHistoryPopover/index.vue';
import type { SessionHistoryData } from '@/views/SearchView/types';

enableAutoUnmount(afterEach);

function openPicker() {
    const data: SessionHistoryData = {
        activeSessionId: 1,
        searchQuery: '',
        isLoading: false,
        toggleShortcut: 'Mod+H',
        sessions: Array.from({ length: 24 }, (_, index) => ({
            id: index + 1,
            session_id: `session-${index + 1}`,
            title: `Topic ${index + 1}`,
            created_at: '2026-05-20 08:00:00',
            updated_at: '2026-05-20 09:00:00',
            last_message_at: '2026-05-20 09:00:00',
            last_message_preview: 'Preview',
            model: '',
            provider_id: null,
            permission_mode: null,
            speed_mode: 'standard',
            message_count: 1,
            status_badge_dismissed_turn_id: null,
            pending_terminal_status: null,
            pinned_at: null,
            archived_at: null,
            displayStatus: null,
        })),
    };
    const onSessionOpen = vi.fn();
    const wrapper = mount(SessionHistoryPopover, { props: { data, onSessionOpen } });
    wrapper.vm.handleOverlayShown();
    const key = (key: string) =>
        wrapper.vm.handleKeyDown(new KeyboardEvent('keydown', { key, repeat: true }));
    return { wrapper, key, onSessionOpen };
}

const originalScrollIntoView = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'scrollIntoView'
);
beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
        configurable: true,
        value: vi.fn(),
    });
});
afterEach(() => {
    if (originalScrollIntoView)
        Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScrollIntoView);
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    vi.restoreAllMocks();
});

describe('user navigates topics across multiple pages', () => {
    it('user given overlapping search words when reading a matching topic then sees every match without changing the title or preview', async () => {
        const { wrapper } = openPicker();
        const data = wrapper.props('data')!;
        const title = 'TouchAI touchai 中文';
        const preview = 'Keep TouchAI and touchAI together';
        await wrapper.setProps({
            data: {
                ...data,
                searchQuery: ' touch AI TOUCH ',
                sessions: [{ ...data.sessions[0]!, title, last_message_preview: preview }],
            },
        });
        const titleElement = wrapper.get('.history-session-title');
        const previewElement = wrapper.get('.history-session-preview');
        expect(titleElement.text()).toBe(title);
        expect(previewElement.text()).toBe(preview);
        expect(
            titleElement.findAll('[data-slot="highlight"]').map((match) => match.text())
        ).toEqual(['TouchAI', 'touchai']);
        expect(
            previewElement.findAll('[data-slot="highlight"]').map((match) => match.text())
        ).toEqual(['TouchAI', 'touchAI']);
    });

    it('user given a stationary pointer when holding Down then opens the topic reached by the keyboard', async () => {
        const { wrapper, key, onSessionOpen } = openPicker();
        const rows = wrapper.findAll('.history-session-row');
        rows[0]!.element.dispatchEvent(
            new MouseEvent('pointermove', { clientX: 50, clientY: 100, bubbles: true })
        );
        for (let index = 0; index < 15; index += 1) {
            key('ArrowDown');
            await wrapper.vm.$nextTick();
            await rows[2]!.trigger('mouseenter');
            rows[2]!.element.dispatchEvent(
                new MouseEvent('pointermove', { clientX: 50, clientY: 100, bubbles: true })
            );
        }
        key('ArrowUp');
        key('Enter');
        await flushPromises();
        expect(onSessionOpen).toHaveBeenCalledWith(15);
    });

    it('user given keyboard navigation when moving the pointer then opens the pointed topic', async () => {
        const { wrapper, key, onSessionOpen } = openPicker();
        key('ArrowDown');
        await wrapper.vm.$nextTick();
        wrapper
            .findAll('.history-session-row')[8]!
            .element.dispatchEvent(
                new MouseEvent('pointermove', { clientX: 50, clientY: 160, bubbles: true })
            );
        key('Enter');
        await flushPromises();
        expect(onSessionOpen).toHaveBeenCalledWith(9);
    });
});
