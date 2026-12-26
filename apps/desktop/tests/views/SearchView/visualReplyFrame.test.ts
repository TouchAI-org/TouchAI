import { mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import VisualReplyFrame from '@/components/VisualReplyFrame.vue';
import { VISUAL_REPLY_THEME_CHANGE_EVENT } from '@/utils/visualReply/theme';

const wrappers: VueWrapper[] = [];
const createSrcdoc = vi.fn((source: string, nonce: string) => `${source}:${nonce}`);
const postMessage = vi.fn();

function render(source = '<p>Artifact</p>') {
    const wrapper = mount(VisualReplyFrame, {
        props: { source, createSrcdoc },
    });
    Object.defineProperty(wrapper.get('iframe').element, 'contentWindow', {
        configurable: true,
        value: window,
    });
    wrappers.push(wrapper);
    return wrapper;
}

function sendFrameMessage(
    wrapper: VueWrapper,
    data: { channel: string; nonce: string; type: string; value: unknown }
): void {
    const frame = wrapper.get('iframe').element as HTMLIFrameElement;
    const event = new MessageEvent('message', { data });
    Object.defineProperty(event, 'source', { value: frame.contentWindow });
    window.dispatchEvent(event);
}

afterEach(() => {
    wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
    createSrcdoc.mockClear();
    postMessage.mockClear();
    vi.restoreAllMocks();
});

describe('when an isolated visual reply is displayed', () => {
    it('user given a subscribed native document when it is replaced or closed then configuration messages cannot reach a different document', async () => {
        let deliver: (value: unknown) => void = () => {};
        let stopped = 0;
        const wrapper = mount(VisualReplyFrame, {
            props: {
                source: '',
                createSrcdoc,
                nativeDocument: {
                    url: 'https://miniapp-old.invalid/index.html',
                    nonce: 'old',
                    request: async () => ({}),
                    subscribe: async (callback: (value: unknown) => void) => {
                        deliver = callback;
                        return () => {
                            stopped++;
                        };
                    },
                },
            },
        });
        wrappers.push(wrapper);
        Object.defineProperty(wrapper.get('iframe').element, 'contentWindow', {
            configurable: true,
            value: window,
        });
        vi.spyOn(window, 'postMessage').mockImplementation(postMessage);
        await nextTick();
        const frame = wrapper.get('iframe').element;
        deliver({ type: 'configuration-changed', nonce: 'old', generation: 1 });
        expect(postMessage).toHaveBeenCalledWith(
            { type: 'configuration-changed', nonce: 'old', generation: 1 },
            '*'
        );
        expect(wrapper.get('iframe').element).toBe(frame);
        await wrapper.setProps({
            nativeDocument: {
                url: 'https://miniapp-new.invalid/index.html',
                nonce: 'new',
                request: async () => ({}),
            },
        });
        postMessage.mockClear();
        deliver({ type: 'configuration-changed', nonce: 'old', generation: 2 });
        expect(postMessage).not.toHaveBeenCalled();
        expect(stopped).toBe(1);
        wrapper.unmount();
        deliver({ type: 'configuration-changed', nonce: 'old', generation: 3 });
        expect(postMessage).not.toHaveBeenCalled();
    });
    it('user receives custom host theme metadata without replacing the running document and stops updates on close', async () => {
        let changed = () => {};
        let snapshot = { '--touchai-color-text-primary': '#112233', $miniapp: { locale: 'zh-CN' } };
        let subscribed = false;
        const wrapper = mount(VisualReplyFrame, {
            props: {
                source: '<input>',
                createSrcdoc,
                themeSource: {
                    read: () => snapshot,
                    subscribe: (callback: () => void) => {
                        changed = callback;
                        subscribed = true;
                        return () => {
                            subscribed = false;
                        };
                    },
                },
            },
        });
        wrappers.push(wrapper);
        Object.defineProperty(wrapper.get('iframe').element, 'contentWindow', {
            configurable: true,
            value: window,
        });
        vi.spyOn(window, 'postMessage').mockImplementation(postMessage);
        const srcdoc = (wrapper.get('iframe').element as HTMLIFrameElement).srcdoc;
        const nonce = srcdoc.slice(srcdoc.lastIndexOf(':') + 1);
        sendFrameMessage(wrapper, {
            channel: 'touchai-visual-reply',
            nonce,
            type: 'ready',
            value: true,
        });
        expect(postMessage).toHaveBeenLastCalledWith(
            expect.objectContaining({ value: snapshot }),
            '*'
        );
        snapshot = { ...snapshot, $miniapp: { locale: 'en-US' } };
        changed();
        await nextTick();
        expect(postMessage).toHaveBeenLastCalledWith(
            expect.objectContaining({ value: snapshot }),
            '*'
        );
        expect((wrapper.get('iframe').element as HTMLIFrameElement).srcdoc).toBe(srcdoc);
        expect(subscribed).toBe(true);
        wrapper.unmount();
        expect(subscribed).toBe(false);
    });
    it('user given a native document when mounting then uses its URL and forwards only authenticated messages', async () => {
        const request = vi.fn(async () => ({ ok: true }));
        const wrapper = mount(VisualReplyFrame, {
            props: {
                source: 'native',
                createSrcdoc,
                nativeDocument: {
                    url: 'https://miniapp-test.invalid/app.html',
                    nonce: 'native-token',
                    request,
                },
            },
        });
        wrappers.push(wrapper);
        Object.defineProperty(wrapper.get('iframe').element, 'contentWindow', {
            configurable: true,
            value: window,
        });
        vi.spyOn(window, 'postMessage').mockImplementation(postMessage);
        expect(wrapper.get('iframe').attributes('src')).toBe(
            'https://miniapp-test.invalid/app.html'
        );
        expect(wrapper.get('iframe').attributes('srcdoc')).toBeUndefined();
        expect(createSrcdoc).not.toHaveBeenCalled();
        sendFrameMessage(wrapper, {
            channel: 'touchai-miniapp',
            nonce: 'old',
            type: 'request',
            value: {},
        });
        await nextTick();
        expect(request).not.toHaveBeenCalled();
        sendFrameMessage(wrapper, {
            channel: 'touchai-miniapp',
            nonce: 'native-token',
            type: 'request',
            value: {},
        });
        await nextTick();
        expect(request).toHaveBeenCalledOnce();
        expect(postMessage).toHaveBeenCalledWith({ ok: true }, '*');
    });
    it('user keeps the running visual when the host theme changes', async () => {
        const wrapper = render();
        await nextTick();
        vi.spyOn(window, 'postMessage').mockImplementation(postMessage);
        const srcdoc = (wrapper.get('iframe').element as HTMLIFrameElement).srcdoc;
        const nonce = srcdoc.slice(srcdoc.lastIndexOf(':') + 1);

        sendFrameMessage(wrapper, {
            channel: 'touchai-visual-reply',
            nonce,
            type: 'ready',
            value: true,
        });
        await wrapper.vm.$nextTick();
        window.dispatchEvent(new Event(VISUAL_REPLY_THEME_CHANGE_EVENT));

        expect((wrapper.get('iframe').element as HTMLIFrameElement).srcdoc).toBe(srcdoc);
        expect(createSrcdoc).toHaveBeenCalledTimes(1);
        expect(postMessage).toHaveBeenCalledWith(
            expect.objectContaining({ type: 'theme', channel: 'touchai-visual-reply' }),
            '*'
        );
    });

    it('user receives one ready event, bounded resize updates, script errors, and disposal', async () => {
        const onDispose = vi.fn();
        const wrapper = mount(VisualReplyFrame, {
            props: { source: '<p>Artifact</p>', createSrcdoc },
            attrs: { onDispose },
        });
        Object.defineProperty(wrapper.get('iframe').element, 'contentWindow', {
            configurable: true,
            value: window,
        });
        wrappers.push(wrapper);
        await nextTick();
        const srcdoc = (wrapper.get('iframe').element as HTMLIFrameElement).srcdoc;
        const nonce = srcdoc.slice(srcdoc.lastIndexOf(':') + 1);

        sendFrameMessage(wrapper, {
            channel: 'touchai-visual-reply',
            nonce,
            type: 'ready',
            value: true,
        });
        sendFrameMessage(wrapper, {
            channel: 'touchai-visual-reply',
            nonce,
            type: 'ready',
            value: true,
        });
        sendFrameMessage(wrapper, {
            channel: 'touchai-visual-reply',
            nonce,
            type: 'resize',
            value: 1300,
        });
        sendFrameMessage(wrapper, {
            channel: 'touchai-visual-reply',
            nonce,
            type: 'error',
            value: 'script failed',
        });
        await wrapper.vm.$nextTick();

        expect(wrapper.emitted('ready')).toHaveLength(1);
        expect(wrapper.emitted('resize')).toEqual([[900]]);
        expect(wrapper.emitted('error')).toEqual([['VISUAL_REPLY_FAILED']]);
        wrapper.unmount();
        expect(onDispose).toHaveBeenCalledOnce();
    });

    it('user sees an error when a document cannot be constructed', async () => {
        const wrapper = mount(VisualReplyFrame, {
            props: {
                source: '<p>Bad</p>',
                createSrcdoc: () => {
                    throw new Error('unsupported document');
                },
            },
        });
        await nextTick();
        Object.defineProperty(wrapper.get('iframe').element, 'contentWindow', {
            configurable: true,
            value: window,
        });
        wrappers.push(wrapper);
        await wrapper.vm.$nextTick();

        expect(wrapper.get('iframe').attributes('srcdoc')).toBe('');
        expect(wrapper.emitted('error')).toEqual([['VISUAL_REPLY_FAILED']]);
    });
});
