import MarkdownRemoteImage from '@components/MarkdownRemoteImage.vue';
import { flushPromises, mount } from '@vue/test-utils';
import type { ImageNodeProps } from 'markstream-vue';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineComponent, h, type PropType } from 'vue';

import { privacyApiKey } from '@/app/api/privacy';
import { assemblePrivacyWindow } from '@/app/composition/privacy';

import { createSettingsWindowFixture } from '../utils/settingsWindow';

let fixture: ReturnType<typeof createSettingsWindowFixture>;
let privacy: ReturnType<typeof assemblePrivacyWindow>;

beforeEach(async () => {
    fixture = createSettingsWindowFixture();
    privacy = assemblePrivacyWindow(fixture.window.privacySettings);
    fixture.app.provide(privacyApiKey, privacy.api);
    await fixture.initialize();
    await privacy.api.updatePrivacyFilterSettings({
        ...privacy.api.getPrivacyFilterSettings(),
        enabled: false,
    });
});

const ImageNodeStub = defineComponent({
    name: 'ImageNode',
    props: {
        node: { type: Object as PropType<ImageNodeProps['node']>, required: true },
    },
    emits: ['load', 'error'],
    setup(props, { emit }) {
        return () =>
            h('img', {
                src: props.node.src,
                alt: props.node.alt,
                onLoad: () => emit('load'),
                onError: () => emit('error'),
            });
    },
});

const wrappers: ReturnType<typeof mount>[] = [];
afterEach(() => {
    wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
    privacy.dispose();
    fixture.dispose();
});

const imageNode = (src: string): ImageNodeProps['node'] => ({
    type: 'image',
    src,
    alt: 'Article cover',
    title: null,
    raw: `![Article cover](${src})`,
});

function mountRemoteImage(src: string) {
    const wrapper = mount(MarkdownRemoteImage, {
        props: { node: imageNode(src) },
        global: {
            ...fixture.viewOptions.global,
            provide: {
                ...fixture.viewOptions.global.provide,
                [privacyApiKey as symbol]: privacy.api,
            },
            stubs: { ImageNode: ImageNodeStub },
        },
    });
    wrappers.push(wrapper);
    return wrapper;
}

describe('given a Markdown message contains a remote image', () => {
    it('user sees the image immediately when the message renders', () => {
        const src = 'https://images.example.test/article-cover.png';
        const wrapper = mountRemoteImage(src);

        expect(wrapper.get('img').attributes('src')).toBe(src);
        expect(wrapper.find('button').exists()).toBe(false);
    });

    it('user sees the new image immediately when its source changes', async () => {
        const wrapper = mountRemoteImage('https://images.example.test/first.png');
        const src = 'https://images.example.test/second.png';

        await wrapper.setProps({ node: imageNode(src) });

        expect(wrapper.get('img').attributes('src')).toBe(src);
        expect(wrapper.find('button').exists()).toBe(false);
    });

    it('user can focus a loaded remote image as a preview action', async () => {
        const src = 'https://images.example.test/article-cover.png';
        const wrapper = mountRemoteImage(src);
        const image = wrapper.get('img');
        Object.defineProperties(image.element, {
            currentSrc: { configurable: true, value: src },
            naturalWidth: { configurable: true, value: 640 },
        });

        await image.trigger('load');

        expect(wrapper.get('[data-markdown-image]').attributes()).toMatchObject({
            role: 'button',
            tabindex: '0',
            'aria-haspopup': 'dialog',
        });
    });

    it('user cannot open the preview when a remote image fails to load', async () => {
        const wrapper = mountRemoteImage('https://images.example.test/missing.png');

        await wrapper.get('img').trigger('error');

        expect(wrapper.find('[role="button"]').exists()).toBe(false);
        expect(wrapper.find('button').exists()).toBe(false);
    });

    it('user enables privacy protection then a remote image stays hidden while local images remain available', async () => {
        await privacy.api.updatePrivacyFilterSettings({
            ...privacy.api.getPrivacyFilterSettings(),
            enabled: true,
        });
        await flushPromises();

        const remote = mountRemoteImage('https://images.example.test/private.png');
        const local = mountRemoteImage('asset://localhost/cover.png');

        expect(remote.find('img').exists()).toBe(false);
        expect(local.get('img').attributes('src')).toBe('asset://localhost/cover.png');
    });
});

describe('given a Markdown message contains a local image', () => {
    it('user still sees the image when the message renders', () => {
        const src = 'asset://localhost/cover.png';
        const wrapper = mountRemoteImage(src);

        expect(wrapper.get('img').attributes('src')).toBe(src);
    });
});
