import { mount } from '@vue/test-utils';
import type { ImageNodeProps } from 'markstream-vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, type PropType } from 'vue';

const { openImagePreview } = vi.hoisted(() => ({ openImagePreview: vi.fn() }));

vi.mock('@/components/ui/image-preview/useImagePreview', () => ({
    useImagePreview: () => ({ open: openImagePreview }),
}));

import MarkdownRemoteImage from '@components/MarkdownRemoteImage.vue';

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
    vi.clearAllMocks();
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
        global: { stubs: { ImageNode: ImageNodeStub } },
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

    it('user can open a loaded remote image in the existing preview', async () => {
        const src = 'https://images.example.test/article-cover.png';
        const wrapper = mountRemoteImage(src);
        const image = wrapper.get('img');
        Object.defineProperties(image.element, {
            currentSrc: { configurable: true, value: src },
            naturalWidth: { configurable: true, value: 640 },
        });

        await image.trigger('load');
        await wrapper.get('[data-markdown-image]').trigger('click');

        expect(wrapper.get('[data-markdown-image]').attributes()).toMatchObject({
            role: 'button',
            tabindex: '0',
            'aria-haspopup': 'dialog',
        });
        expect(openImagePreview).toHaveBeenCalledWith(
            [{ src, name: 'Article cover', element: image.element }],
            0,
            expect.any(HTMLElement)
        );
    });

    it('user cannot open the preview when a remote image fails to load', async () => {
        const wrapper = mountRemoteImage('https://images.example.test/missing.png');

        await wrapper.get('img').trigger('error');

        expect(wrapper.find('[role="button"]').exists()).toBe(false);
        expect(wrapper.find('button').exists()).toBe(false);
    });
});

describe('given a Markdown message contains a local image', () => {
    it('user still sees the image when the message renders', () => {
        const src = 'asset://localhost/cover.png';
        const wrapper = mountRemoteImage(src);

        expect(wrapper.get('img').attributes('src')).toBe(src);
    });
});
