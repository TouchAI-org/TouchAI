import { useTestPrivacyWindow } from '@tests/utils/privacyWindow';

useTestPrivacyWindow();

import { mockTauriCommand } from '@tests/utils/tauri';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import type { AttachmentReference, SessionMessage } from '@/app/api/agent/history';
import { t } from '@/i18n';
import UserMessage from '@/views/SearchView/components/ConversationPanel/components/UserMessage.vue';

describe('given a sent user message timestamp', () => {
    afterEach(() => vi.useRealTimers());

    it('user sees the full local date as a tooltip on the short time', () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(2026, 10, 28, 15));
        const timestamp = new Date(2026, 10, 28, 8, 2).getTime();
        const wrapper = mount(UserMessage, {
            props: { message: { ...messageWith([]), content: 'Hello', timestamp } },
        });
        const time = wrapper.get('time');
        expect(time.text()).toBe('8:02');
        expect(time.attributes('datetime')).toBe(new Date(timestamp).toISOString());
        expect(time.attributes('aria-description')).toBe('2026年11月28日 08:02');
        expect(time.attributes('title')).toBeUndefined();
        wrapper.unmount();
    });

    it('user sees the updated day when returning to a message after midnight', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(2026, 10, 28, 23, 59));
        const wrapper = mount(UserMessage, {
            props: { message: { ...messageWith([]), content: 'Hello', timestamp: Date.now() } },
        });
        vi.setSystemTime(new Date(2026, 10, 29, 0, 1));
        await wrapper
            .get('[data-testid="user-message-bubble"]')
            .trigger('pointerenter', { pointerType: 'mouse' });
        expect(wrapper.get('time').text()).toBe('昨天 23:59');
        wrapper.unmount();
    });

    it('user can still copy a message when its timestamp is invalid', () => {
        const wrapper = mount(UserMessage, {
            props: { message: { ...messageWith([]), content: 'Hello', timestamp: NaN } },
        });
        expect(wrapper.find('time').exists()).toBe(false);
        expect(wrapper.findComponent({ name: 'UiCopyButton' }).exists()).toBe(true);
        wrapper.unmount();
    });
});

const clipboardWriteTextMock = vi.hoisted(() => vi.fn());
const notifyMock = vi.hoisted(() => vi.fn());

vi.mock('@/app/api/windows/notifications', () => ({ notify: notifyMock }));
vi.mock('@components/AppIcon.vue', () => ({
    default: {
        name: 'AppIconStub',
        props: ['name'],
        template: '<span data-testid="app-icon" :data-name="name" />',
    },
}));

function attachment(
    type: AttachmentReference['type'],
    name: string,
    details: Partial<AttachmentReference> = {}
): AttachmentReference {
    return { id: name, type, name, path: name, originPath: name, ...details };
}

function messageWith(attachments: AttachmentReference[]): SessionMessage {
    return {
        id: 'user-1',
        role: 'user',
        content: '',
        parts: [],
        timestamp: 1,
        attachments,
    };
}

describe('a sent user message', () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it('user gets the message copied without a system notification', async () => {
        mockTauriCommand('write_clipboard_text', (payload) =>
            clipboardWriteTextMock((payload as { text: string }).text)
        );
        clipboardWriteTextMock.mockResolvedValue(undefined);
        const wrapper = mount(UserMessage, {
            props: { message: { ...messageWith([]), content: 'Copy this message' } },
        });

        await wrapper.get('[data-copy-button]').trigger('click');
        await flushPromises();

        expect(clipboardWriteTextMock).toHaveBeenCalledWith('Copy this message');
        expect(wrapper.find('[data-copy-state="copied"]').exists()).toBe(true);
        expect(notifyMock).not.toHaveBeenCalled();
        wrapper.unmount();
    });
});

describe('a saved message with attachments', () => {
    it('user given multiple files when activating the stack then can expand and collapse the named attachments', async () => {
        const wrapper = mount(UserMessage, {
            props: {
                message: messageWith([
                    attachment('file', 'first.pdf'),
                    attachment('file', 'second.txt'),
                ]),
            },
        });
        const toggle = wrapper.get('button[aria-controls][aria-expanded]');
        expect(toggle.text()).toBe('');
        expect(toggle.attributes('aria-expanded')).toBe('false');
        await toggle.trigger('click');
        expect(toggle.attributes('aria-expanded')).toBe('true');
        expect(wrapper.text()).toContain('first.pdf');
        expect(wrapper.text()).toContain('second.txt');
        await toggle.trigger('click');
        expect(toggle.attributes('aria-expanded')).toBe('false');
        wrapper.unmount();
    });

    it('user given a saved image when viewing attachments then has a named preview button', () => {
        const wrapper = mount(UserMessage, {
            props: {
                message: messageWith([
                    attachment('image', 'photo.png', { preview: 'data:image/png;base64,AAAA' }),
                ]),
            },
        });
        expect(wrapper.get('button[aria-haspopup="dialog"]').attributes('aria-label')).toContain(
            'photo.png'
        );
        wrapper.unmount();
    });

    it('user given multiple images when viewing the message then can reach every thumbnail without expanding a group or reading count labels', () => {
        const wrapper = mount(UserMessage, {
            props: {
                message: messageWith([
                    attachment('image', 'first.png', { preview: '/first.png' }),
                    attachment('image', 'second.png', { preview: '/second.png' }),
                ]),
            },
        });
        const images = wrapper.get('[data-attachment-kind="images"]');
        expect(images.findAll('button[aria-haspopup="dialog"]')).toHaveLength(2);
        expect(images.find('[aria-expanded], [inert], li[aria-hidden="true"]').exists()).toBe(
            false
        );
        expect(images.text()).toBe('');
        wrapper.unmount();
    });

    it('user given an unavailable image when loading fails then still sees the filename without a broken preview control', async () => {
        const wrapper = mount(UserMessage, {
            props: {
                message: messageWith([
                    attachment('image', 'unavailable.png', { preview: '/missing.png' }),
                ]),
            },
        });
        await wrapper.get('img').trigger('error');
        expect(wrapper.text()).toContain('unavailable.png');
        expect(wrapper.find('button[aria-haspopup="dialog"]').exists()).toBe(false);
        wrapper.unmount();
    });
    it('user sees files above images in separate lists even when they were added out of order', () => {
        const wrapper = mount(UserMessage, {
            props: {
                message: messageWith([
                    attachment('image', 'first.png', { preview: 'data:image/png;base64,AAAA' }),
                    attachment('file', 'report.pdf', { size: 2048 }),
                    attachment('image', 'archived.png', { size: 4096 }),
                    attachment('image', 'second.png', { preview: 'data:image/png;base64,BBBB' }),
                    attachment('file', 'empty.txt', { size: 0 }),
                ]),
            },
        });

        const lists = wrapper.findAll('ul');
        expect(lists).toHaveLength(2);
        expect(lists[0]!.findAll('li').map((item) => item.text())).toEqual([
            expect.stringMatching(/report\.pdf\s*2\.0 KB/),
            expect.stringMatching(/archived\.png\s*4\.0 KB/),
            expect.stringMatching(/empty\.txt\s*0 B/),
        ]);
        expect(lists[1]!.findAll('img').map((image) => image.attributes('alt'))).toEqual([
            'first.png',
            'second.png',
        ]);

        wrapper.unmount();
    });

    it('user sees a named file card when a saved image has no preview', () => {
        const wrapper = mount(UserMessage, {
            props: { message: messageWith([attachment('image', '')]) },
        });

        expect(wrapper.findAll('ul')).toHaveLength(1);
        expect(wrapper.get('li').text()).toBe(t('conversation.attachment.unnamedImage'));
        expect(wrapper.find('[role="img"]').exists()).toBe(false);
        expect(wrapper.find('img').exists()).toBe(false);

        wrapper.unmount();
    });

    it('user sees a saved image move to the thumbnails when its preview becomes available', async () => {
        const wrapper = mount(UserMessage, {
            props: { message: messageWith([attachment('image', 'archived.png')]) },
        });

        expect(wrapper.get('li').text()).toBe('archived.png');
        const preview = 'data:image/png;base64,AAAA';
        await wrapper.setProps({
            message: messageWith([attachment('image', 'archived.png', { preview })]),
        });

        expect(wrapper.findAll('ul')).toHaveLength(1);
        expect(wrapper.get('img').attributes('alt')).toBe('archived.png');
        expect(wrapper.get('img').attributes('src')).toBe(preview);
        expect(wrapper.get('button[aria-haspopup="dialog"]').attributes('aria-label')).toContain(
            'archived.png'
        );

        wrapper.unmount();
    });

    it('user sees a file without a size when reopening an attachment with unknown metadata', () => {
        const wrapper = mount(UserMessage, {
            props: { message: messageWith([attachment('file', '')]) },
        });

        expect(wrapper.get('li').text()).toBe(t('conversation.attachment.unnamedFile'));
        expect(wrapper.findAll('ul')).toHaveLength(1);

        wrapper.unmount();
    });

    it('user sees no attachment lists when reopening a message without attachments', () => {
        const message = messageWith([]);
        delete message.attachments;
        const wrapper = mount(UserMessage, { props: { message } });

        expect(wrapper.find('ul').exists()).toBe(false);

        wrapper.unmount();
    });

    it('user sees the updated file name and size when an attachment changes', async () => {
        const wrapper = mount(UserMessage, {
            props: { message: messageWith([attachment('file', 'report.pdf', { size: 2048 })]) },
        });

        await wrapper.setProps({
            message: messageWith([attachment('file', 'notes.txt', { size: 128 })]),
        });

        expect(wrapper.get('li').text()).toMatch(/notes\.txt\s*128 B/);
        expect(wrapper.text()).not.toContain('report.pdf');

        wrapper.unmount();
    });

    it('user keeps the source image while offscreen decoding is deferred', async () => {
        const originalPreview = 'data:image/png;base64,AAAA';
        const wrapper = mount(UserMessage, {
            props: {
                message: messageWith([
                    attachment('image', 'photo.png', { preview: originalPreview }),
                ]),
            },
        });

        const image = wrapper.get('img');
        expect(image.attributes('decoding')).toBe('async');
        expect(image.attributes('loading')).toBe('lazy');
        expect(image.attributes('src')).toBe(originalPreview);
        const preview = 'data:image/gif;base64,BBBB';
        await wrapper.setProps({
            message: messageWith([attachment('image', 'animation.gif', { preview })]),
        });
        expect(wrapper.get('img').attributes('src')).toBe(preview);

        wrapper.unmount();
    });
});

describe('UserMessage overflow observation', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('user gets a newly added long text measured through its resize observer', async () => {
        const observed: Element[] = [];
        vi.stubGlobal(
            'ResizeObserver',
            class {
                observe(element: Element) {
                    observed.push(element);
                }
                disconnect() {}
            }
        );
        const wrapper = mount(UserMessage, {
            props: {
                message: {
                    id: 'user-growing',
                    role: 'user',
                    content: '',
                    parts: [],
                    timestamp: 1,
                } as SessionMessage,
            },
        });

        expect(observed).toHaveLength(0);

        await wrapper.setProps({
            message: {
                id: 'user-growing',
                role: 'user',
                content: Array.from({ length: 10 }, (_, index) => `line ${index}`).join('\n'),
                parts: [],
                timestamp: 1,
            } as SessionMessage,
        });
        await nextTick();

        expect(observed).toHaveLength(1);
        expect(observed[0]).toBe(wrapper.get('.user-text').element);
        wrapper.unmount();
    });
});

describe('UserMessage queued editing style', () => {
    it('user gets normal text color while editing a queued message', () => {
        const wrapper = mount(UserMessage, {
            props: {
                message: {
                    id: 'user-editing',
                    role: 'user',
                    content: 'Edit me',
                    parts: [],
                    timestamp: 1,
                    pendingDelivery: 'queue',
                } as SessionMessage,
                editing: true,
            },
        });

        const text = wrapper.get('.user-text');
        expect(text.classes()).toContain('text-message-foreground');
        expect(text.classes()).not.toContain('text-message-muted');
        wrapper.unmount();
    });
});

describe('user drags a queued message', () => {
    it('user cannot start selecting its text while the queue can be reordered', () => {
        const wrapper = mount(UserMessage, {
            props: {
                message: {
                    id: 'user-sortable',
                    role: 'user',
                    content: 'Sort me',
                    parts: [],
                    timestamp: 1,
                    pendingDelivery: 'queue',
                } as SessionMessage,
                sortable: true,
            },
        });

        const event = new MouseEvent('mousedown', {
            bubbles: true,
            button: 0,
            cancelable: true,
        });
        wrapper.get('.user-text').element.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(true);
        wrapper.unmount();
    });

    it('user can still select a lone queued message because it cannot be reordered', () => {
        const wrapper = mount(UserMessage, {
            props: {
                message: {
                    id: 'user-unsortable',
                    role: 'user',
                    content: 'Select me',
                    parts: [],
                    timestamp: 1,
                    pendingDelivery: 'queue',
                } as SessionMessage,
            },
        });

        const event = new MouseEvent('mousedown', {
            bubbles: true,
            button: 0,
            cancelable: true,
        });
        wrapper.get('.user-text').element.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(false);
        wrapper.unmount();
    });
});

describe('UserMessage long content', () => {
    it('user given a long message when toggling Show more then can read and collapse the full text', async () => {
        const content = Array.from({ length: 10 }, (_, index) => `line ${index + 1}`).join('\n');
        const wrapper = mount(UserMessage, {
            props: {
                message: {
                    id: 'user-long',
                    role: 'user',
                    content,
                    parts: [],
                    timestamp: 1,
                } as SessionMessage,
            },
        });

        const text = wrapper.get('.user-text');
        expect(text.classes()).toContain('line-clamp-6');
        expect(text.attributes('data-collapsed')).toBe('true');

        const toggle = wrapper.get('[data-testid="user-message-expand-toggle"]');
        expect(toggle.text()).toBe('展开更多');
        expect(toggle.attributes('aria-expanded')).toBe('false');

        await toggle.trigger('click');

        expect(wrapper.get('.user-text').classes()).not.toContain('line-clamp-6');
        expect(wrapper.get('[data-testid="user-message-expand-toggle"]').text()).toContain('收起');
        expect(
            wrapper.get('[data-testid="user-message-expand-toggle"]').attributes('aria-expanded')
        ).toBe('true');

        await wrapper.get('[data-testid="user-message-expand-toggle"]').trigger('click');
        expect(wrapper.get('.user-text').classes()).toContain('line-clamp-6');
        expect(toggle.text()).toBe('展开更多');
        expect(toggle.attributes('aria-expanded')).toBe('false');

        wrapper.unmount();
    });

    it('user sees no expand control on a short message', () => {
        const wrapper = mount(UserMessage, {
            props: {
                message: {
                    id: 'user-short',
                    role: 'user',
                    content: 'short text',
                    parts: [],
                    timestamp: 1,
                } as SessionMessage,
            },
        });

        expect(wrapper.find('[data-testid="user-message-expand-toggle"]').exists()).toBe(false);

        wrapper.unmount();
    });

    it('user gets the expand control when the rendered bubble overflows', async () => {
        const wrapper = mount(UserMessage, {
            props: {
                message: {
                    id: 'user-measured',
                    role: 'user',
                    content: 'short text',
                    parts: [],
                    timestamp: 1,
                } as SessionMessage,
            },
        });
        const text = wrapper.get('.user-text').element;
        Object.defineProperty(text, 'clientHeight', { configurable: true, value: 96 });
        Object.defineProperty(text, 'scrollHeight', { configurable: true, value: 240 });

        window.dispatchEvent(new Event('resize'));
        await wrapper.vm.$nextTick();

        expect(wrapper.find('[data-testid="user-message-expand-toggle"]').exists()).toBe(true);

        Object.defineProperty(text, 'scrollHeight', { configurable: true, value: 97 });
        window.dispatchEvent(new Event('resize'));
        await wrapper.vm.$nextTick();

        expect(wrapper.find('[data-testid="user-message-expand-toggle"]').exists()).toBe(false);

        wrapper.unmount();
    });

    it('user gets a changed message measured and reset to its collapsed state', async () => {
        const wrapper = mount(UserMessage, {
            props: {
                message: {
                    id: 'user-first',
                    role: 'user',
                    content: Array.from({ length: 10 }, (_, index) => `line ${index}`).join('\n'),
                    parts: [],
                    timestamp: 1,
                } as SessionMessage,
            },
        });
        await wrapper.get('[data-testid="user-message-expand-toggle"]').trigger('click');
        expect(
            wrapper.get('[data-testid="user-message-expand-toggle"]').attributes('aria-expanded')
        ).toBe('true');

        await wrapper.setProps({
            message: {
                id: 'user-second',
                role: 'user',
                content: Array.from({ length: 10 }, (_, index) => `next ${index}`).join('\n'),
                parts: [],
                timestamp: 1,
            } as SessionMessage,
        });
        await wrapper.vm.$nextTick();

        expect(wrapper.get('.user-text').classes()).toContain('line-clamp-6');
        expect(
            wrapper.get('[data-testid="user-message-expand-toggle"]').attributes('aria-expanded')
        ).toBe('false');

        await wrapper.setProps({
            message: {
                id: 'user-second',
                role: 'user',
                content: 'now short',
                parts: [],
                timestamp: 1,
            } as SessionMessage,
        });
        await wrapper.vm.$nextTick();

        expect(wrapper.find('[data-testid="user-message-expand-toggle"]').exists()).toBe(false);

        wrapper.unmount();
    });
});

describe('UserMessage pending delivery', () => {
    it('user sees a queued message with muted tool-call text and a matching dashed outline', () => {
        const wrapper = mount(UserMessage, {
            props: {
                message: {
                    id: 'pending-1',
                    role: 'user',
                    content: 'queued text',
                    parts: [],
                    timestamp: 1,
                    pendingDelivery: 'queue',
                } as SessionMessage,
            },
        });

        const bubble = wrapper.get('[data-pending-delivery="queue"]');
        expect(bubble.classes()).toContain('border-dashed');
        expect(bubble.classes()).toContain('border-message-muted');
        expect(bubble.classes()).toContain('bg-transparent');
        expect(wrapper.get('.user-text').classes()).toContain('text-message-muted');
        expect(wrapper.get('.user-text').classes()).not.toContain('text-message-foreground');
        expect(wrapper.findComponent({ name: 'UiCopyButton' }).exists()).toBe(false);

        wrapper.unmount();
    });

    it('user sees icon-only steer, edit, and cancel actions on a queued message', async () => {
        const wrapper = mount(UserMessage, {
            props: {
                message: {
                    id: 'pending-queue',
                    role: 'user',
                    content: 'queued text',
                    parts: [],
                    timestamp: 1,
                    pendingDelivery: 'queue',
                } as SessionMessage,
            },
        });

        expect(wrapper.find('[data-testid="pending-message-actions"]').exists()).toBe(true);
        const sendNow = wrapper.get('[data-testid="pending-message-send-now"]');
        expect(sendNow.text().trim()).toBe('');
        expect(sendNow.attributes('aria-label')).toBe('插队');
        expect(sendNow.attributes('aria-description')).toBeUndefined();
        expect(sendNow.attributes('title')).toBeUndefined();
        expect(sendNow.attributes('data-tooltip-state')).toBeUndefined();
        const sendNowIcon = sendNow.get('[data-testid="app-icon"]');
        expect(sendNowIcon.attributes('data-name')).toBe('arrow-big-up');
        for (const testId of [
            'pending-message-send-now',
            'pending-message-edit',
            'pending-message-remove',
        ]) {
            expect(
                wrapper.get(`[data-testid="${testId}"] [data-testid="app-icon"]`).classes()
            ).toEqual(expect.arrayContaining(['h-3.5', 'w-3.5']));
        }
        for (const testId of [
            'pending-message-send-now',
            'pending-message-edit',
            'pending-message-remove',
        ]) {
            expect(wrapper.get(`[data-testid="${testId}"]`).classes()).not.toContain(
                'hover:bg-surface-hover'
            );
        }
        expect(
            wrapper
                .get('[data-testid="pending-message-edit"] [data-testid="app-icon"]')
                .attributes('data-name')
        ).toBe('edit');
        expect(
            wrapper
                .get('[data-testid="pending-message-remove"] [data-testid="app-icon"]')
                .attributes('data-name')
        ).toBe('x');
        expect(wrapper.find('[data-testid="pending-message-priority"]').exists()).toBe(false);

        await wrapper.get('[data-testid="pending-message-send-now"]').trigger('click');
        await wrapper.get('[data-testid="pending-message-edit"]').trigger('click');
        await wrapper.get('[data-testid="pending-message-remove"]').trigger('click');

        expect(wrapper.emitted('sendNow')).toEqual([['pending-queue']]);
        expect(wrapper.emitted('edit')).toEqual([['pending-queue']]);
        expect(wrapper.emitted('remove')).toEqual([['pending-queue']]);

        wrapper.unmount();
    });

    it('user sees a queued message highlighted as editing in the composer', async () => {
        const wrapper = mount(UserMessage, {
            props: {
                editing: true,
                message: {
                    id: 'pending-editing',
                    role: 'user',
                    content: 'queued text being edited',
                    parts: [],
                    timestamp: 1,
                    pendingDelivery: 'queue',
                } as SessionMessage,
            },
        });

        const bubble = wrapper.get('[data-pending-delivery="queue"]');
        expect(bubble.attributes('data-editing')).toBe('true');
        expect(bubble.classes()).toContain('border-message-muted');
        expect(bubble.classes()).toContain('bg-transparent');
        expect(bubble.classes()).not.toContain('border-primary-400');
        expect(bubble.classes()).not.toContain('bg-primary-50');
        const actions = wrapper.get('[data-testid="pending-message-actions"]');
        expect(actions.classes()).toContain('text-message-muted');
        expect(actions.classes()).not.toContain('text-message-foreground');
        const editStatus = wrapper.get('[data-testid="pending-message-edit-status"]');
        expect(editStatus.text()).toBe('编辑中');
        expect(editStatus.classes()).not.toContain('text-primary-600');
        expect(wrapper.get('[data-testid="pending-message-cancel-edit"]').text()).toBe('取消');

        for (const testId of [
            'pending-message-send-now',
            'pending-message-edit',
            'pending-message-remove',
        ]) {
            expect(wrapper.find(`[data-testid="${testId}"]`).exists()).toBe(false);
        }

        await wrapper.get('[data-testid="pending-message-cancel-edit"]').trigger('click');
        expect(wrapper.emitted('cancelEdit')).toEqual([['pending-editing']]);

        wrapper.unmount();
    });

    it('user given a pending steer when viewing the message then sees the solid message bubble', () => {
        const wrapper = mount(UserMessage, {
            props: {
                message: {
                    id: 'pending-priority',
                    role: 'user',
                    content: 'insert text',
                    parts: [],
                    timestamp: 1,
                    pendingDelivery: 'priority',
                } as SessionMessage,
            },
        });

        const bubble = wrapper.get('[data-pending-delivery="priority"]');
        expect(bubble.classes()).toContain('bg-message-bubble');
        expect(bubble.classes()).not.toContain('border-dashed');
        expect(bubble.classes()).not.toContain('bg-transparent');
        expect(wrapper.get('.user-text').classes()).toContain('text-message-foreground');

        wrapper.unmount();
    });

    it('user sees a pending steer as a normal message without pending actions', () => {
        const wrapper = mount(UserMessage, {
            props: {
                message: {
                    id: 'pending-priority',
                    role: 'user',
                    content: 'insert text',
                    parts: [],
                    timestamp: 1,
                    pendingDelivery: 'priority',
                } as SessionMessage,
            },
        });

        expect(wrapper.find('[data-testid="pending-message-actions"]').exists()).toBe(false);
        expect(wrapper.find('[data-testid="pending-message-send-now"]').exists()).toBe(false);
        expect(wrapper.find('[data-testid="pending-message-edit"]').exists()).toBe(false);
        expect(wrapper.find('[data-testid="pending-message-remove"]').exists()).toBe(false);
        expect(wrapper.findComponent({ name: 'UiCopyButton' }).exists()).toBe(true);

        wrapper.unmount();
    });

    it('user given a delivered message when viewing it then sees the normal solid bubble', () => {
        const wrapper = mount(UserMessage, {
            props: {
                message: {
                    id: 'user-1',
                    role: 'user',
                    content: 'delivered text',
                    parts: [],
                    timestamp: 1,
                } as SessionMessage,
            },
        });

        expect(wrapper.find('[data-pending-delivery]').exists()).toBe(false);
        expect(wrapper.get('[data-testid="user-message-bubble"]').classes()).toContain(
            'bg-message-bubble'
        );
        expect(wrapper.get('.user-text').classes()).toContain('text-message-foreground');

        wrapper.unmount();
    });
});
