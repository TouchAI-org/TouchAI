import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { nextTick } from 'vue';

import MiniappFrame from '@/components/MiniappFrame.vue';
import { createMiniappFrameSource } from '@/components/miniapps/document';
import { VISUAL_REPLY_THEME_CHANGE_EVENT } from '@/utils/visualReply/theme';

enableAutoUnmount(afterEach);

describe('user mounts a Miniapp in the shared conversation frame', () => {
    it('user receives app content on the first frame navigation without opening an empty document', () => {
        const wrapper = mount(MiniappFrame, {
            props: {
                source: createMiniappFrameSource({ html: '<h1>First navigation</h1>' }),
                title: 'App',
            },
        });
        expect(wrapper.get('iframe').attributes('srcdoc')).toContain('<h1>First navigation</h1>');
    });

    it('user keeps the running document when the theme changes and releases the shared frame on unmount', async () => {
        const wrapper = mount(MiniappFrame, {
            props: {
                source: createMiniappFrameSource({
                    html: '<h1>Calculator</h1>',
                    parameters: { term: 12 },
                }),
                title: 'Loan planner',
            },
        });
        await nextTick();
        const frame = wrapper.get('iframe');
        const original = frame.attributes('srcdoc');
        expect(frame.attributes('sandbox')).toBe('allow-scripts');
        expect(frame.attributes('title')).toBe('Loan planner');
        expect(original).toContain('<h1>Calculator</h1>');
        window.dispatchEvent(new Event(VISUAL_REPLY_THEME_CHANGE_EVENT));
        await nextTick();
        expect(frame.attributes('srcdoc')).toBe(original);
        wrapper.unmount();
    });

    it('user sees an error and an empty frame when the document payload is invalid', async () => {
        const wrapper = mount(MiniappFrame, { props: { source: '{}', title: 'Broken app' } });
        await nextTick();
        expect(wrapper.emitted('error')).toEqual([['INVALID_DOCUMENT']]);
        expect(wrapper.get('iframe').attributes('srcdoc')).toBe('');
    });

    it('user ignores messages from other frames and a previous invocation after parameters change', async () => {
        const wrapper = mount(MiniappFrame, {
            props: {
                source: createMiniappFrameSource({ html: '<p>App</p>', parameters: { term: 12 } }),
                title: 'Calculator',
            },
        });
        await nextTick();
        const frame = wrapper.get('iframe').element as HTMLIFrameElement;
        const frameNonce = () => {
            const doc = new DOMParser().parseFromString(frame.srcdoc, 'text/html');
            return JSON.parse(
                doc
                    .querySelector('script[data-miniapp-bootstrap]')!
                    .getAttribute('data-miniapp-bootstrap')!
            ).nonce;
        };
        const oldNonce = frameNonce();
        const send = (nonce: string, source: unknown) => {
            const event = new MessageEvent('message', {
                data: { channel: 'touchai-visual-reply', nonce, type: 'ready', value: true },
            });
            Object.defineProperty(event, 'source', { value: source });
            window.dispatchEvent(event);
        };
        Object.defineProperty(frame, 'contentWindow', {
            value: { postMessage() {} },
            configurable: true,
        });
        send(oldNonce, window);
        expect(wrapper.emitted('ready')).toBeUndefined();
        send(oldNonce, frame.contentWindow);
        expect(wrapper.emitted('ready')).toEqual([[]]);
        await wrapper.setProps({
            source: createMiniappFrameSource({ html: '<p>App</p>', parameters: { term: 24 } }),
        });
        send(oldNonce, frame.contentWindow);
        expect(wrapper.emitted('ready')).toEqual([[]]);
        send(frameNonce(), frame.contentWindow);
        expect(wrapper.emitted('ready')).toEqual([[], []]);
    });
});
