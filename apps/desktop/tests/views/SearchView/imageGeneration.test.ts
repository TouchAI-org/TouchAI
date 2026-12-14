import { deferred } from '@tests/utils/productAnalytics';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type ModelOperationsApi, modelOperationsKey } from '@/app/api/models/operations';
import { setLocale, t } from '@/i18n';
import GeneratedImage from '@/views/SearchView/components/GeneratedImage.vue';

const first = { key: 'first', mediaType: 'image/png', size: 8, name: 'first.png' };
const second = { ...first, key: 'second', name: 'second.png' };
const api = () => ({
    preview: vi.fn<ModelOperationsApi['preview']>(async (asset, variant = 'bounded') =>
        variant === 'original' ? `/original/${asset.name}` : `/preview/${asset.name}`
    ),
    saveOriginal: vi.fn<ModelOperationsApi['saveOriginal']>(async () => true),
});
const options = (host: ReturnType<typeof api>) => ({
    attachTo: document.body,
    global: { provide: { [modelOperationsKey as symbol]: host } },
});
beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
});

describe('given a generated image in the conversation', () => {
    it('user releases the preview when closing it and can reopen the saved original', async () => {
        const host = api();
        const wrapper = mount(GeneratedImage, { ...options(host), props: { asset: first } });
        await flushPromises();
        const image = wrapper.get('img').element;
        wrapper.unmount();
        expect(image.hasAttribute('src')).toBe(false);

        const reopened = mount(GeneratedImage, { ...options(host), props: { asset: first } });
        await flushPromises();
        expect(reopened.get('img').attributes('src')).toBe('/original/first.png');
        expect(reopened.find('[data-testid="save-original"]').exists()).toBe(false);
        reopened.unmount();
    });

    it('user releases the old preview when switching to another generated image', async () => {
        const host = api();
        const pending = deferred<string>();
        const wrapper = mount(GeneratedImage, { ...options(host), props: { asset: first } });
        await flushPromises();
        const image = wrapper.get('img').element;
        host.preview.mockReturnValueOnce(pending.promise);
        await wrapper.setProps({ asset: second });
        expect(image.hasAttribute('src')).toBe(false);
        expect(wrapper.find('img').exists()).toBe(false);
        pending.resolve('/original/second.png');
        await flushPromises();
        expect(wrapper.get('img').attributes('src')).toBe('/original/second.png');
        wrapper.unmount();
    });

    it('user can retry a failed image after its broken preview has been released', async () => {
        const host = api();
        const wrapper = mount(GeneratedImage, { ...options(host), props: { asset: first } });
        await flushPromises();
        const image = wrapper.get('img');
        await image.trigger('error');
        expect(image.element.hasAttribute('src')).toBe(false);
        await wrapper.get(`button[aria-label="${t('common.retry')}"]`).trigger('click');
        await flushPromises();
        expect(wrapper.get('img').attributes('src')).toBe('/original/first.png');
        wrapper.unmount();
    });

    it('user loads a saved image without the generation dither then can inspect it without a canvas remount', async () => {
        setLocale('en-US');
        const host = api();
        const wrapper = mount(GeneratedImage, { ...options(host), props: { asset: first } });
        await flushPromises();
        const canvas = wrapper.get('[data-image-generation-canvas]').element;
        const preview = wrapper.get('button[aria-haspopup="dialog"]');
        expect(preview.attributes('disabled')).toBeDefined();
        expect(wrapper.get('[data-slot="image-generation"]').attributes('data-state')).toBe(
            'complete'
        );
        expect(
            wrapper.get('[data-slot="image-generation"]').attributes('data-media-loading')
        ).toBeUndefined();
        expect(wrapper.find('[data-dither-field]').exists()).toBe(false);
        await wrapper.get('img').trigger('load');
        expect(preview.attributes('disabled')).toBeUndefined();
        expect(wrapper.get('[data-slot="image-generation"]').attributes('data-state')).toBe(
            'complete'
        );
        expect(
            wrapper.get('[data-slot="image-generation"]').attributes('data-media-loading')
        ).toBeUndefined();
        expect(wrapper.get('[data-image-generation-canvas]').element).toBe(canvas);
        expect(wrapper.find('[data-testid="save-original"]').exists()).toBe(false);
        wrapper.unmount();
    });

    it('user waits for saved image decoding without a generation placeholder', async () => {
        setLocale('en-US');
        const host = api();
        const wrapper = mount(GeneratedImage, { ...options(host), props: { asset: first } });
        await flushPromises();
        const decoding = Promise.withResolvers<void>();
        const image = wrapper.get('img').element;
        Object.defineProperty(image, 'decode', {
            configurable: true,
            value: () => decoding.promise,
        });

        await wrapper.get('img').trigger('load');
        await flushPromises();
        expect(wrapper.get('[data-slot="image-generation"]').attributes('data-state')).toBe(
            'complete'
        );
        expect(wrapper.find('[data-image-loading]').exists()).toBe(false);
        expect(wrapper.get('[data-slot="image-generation"]').attributes('aria-busy')).toBe('false');
        expect(wrapper.find('[data-dither-field]').exists()).toBe(false);
        expect(wrapper.get('button[aria-haspopup="dialog"]').attributes('disabled')).toBeDefined();

        decoding.resolve();
        await flushPromises();
        expect(wrapper.get('[data-slot="image-generation"]').attributes('data-state')).toBe(
            'complete'
        );
        expect(
            wrapper.get('button[aria-haspopup="dialog"]').attributes('disabled')
        ).toBeUndefined();
        expect(wrapper.find('[data-image-loading]').exists()).toBe(false);
        expect(wrapper.find('[data-dither-field]').exists()).toBe(false);
        wrapper.unmount();
    });

    it('user sees the arrival state only for an image received during the live turn', async () => {
        setLocale('en-US');
        const host = api();
        const wrapper = mount(GeneratedImage, {
            ...options(host),
            props: { asset: first, live: true },
        });
        await flushPromises();
        expect(wrapper.get('[data-slot="image-generation"]').attributes('data-state')).toBe(
            'refining'
        );
        await wrapper.setProps({ live: false });
        expect(wrapper.get('[data-slot="image-generation"]').attributes('data-state')).toBe(
            'refining'
        );

        await wrapper.get('img').trigger('load');
        expect(wrapper.get('[data-slot="image-generation"]').attributes('data-state')).toBe(
            'complete'
        );
        wrapper.unmount();
    });

    it('user retries an unavailable original then receives the preview without exposing private path details', async () => {
        setLocale('en-US');
        const host = api();
        host.preview
            .mockRejectedValueOnce(new Error('local path'))
            .mockRejectedValueOnce(new Error('local path'));
        const wrapper = mount(GeneratedImage, { ...options(host), props: { asset: first } });
        await flushPromises();
        expect(
            wrapper
                .findAll('[role="status"]')
                .map((node) => node.text())
                .some((text) => text.includes('unavailable'))
        ).toBe(true);
        await wrapper.get(`button[aria-label="${t('common.retry')}"]`).trigger('click');
        await flushPromises();
        expect(wrapper.text()).not.toContain('local path');
        expect(wrapper.get('img').attributes('src')).toBe('/original/first.png');
        wrapper.unmount();
    });

    it('user sees a large saved image through the bounded cache instead of the original', async () => {
        const host = api();
        const large = { ...first, size: 7 * 1024 * 1024 };
        const wrapper = mount(GeneratedImage, { ...options(host), props: { asset: large } });
        await flushPromises();
        expect(host.preview).toHaveBeenCalledWith(large, 'bounded');
        expect(wrapper.get('img').attributes('src')).toBe('/preview/first.png');
        wrapper.unmount();
    });

    it('user sees a saved image immediately then receives its cached smaller copy', async () => {
        const host = api();
        const wrapper = mount(GeneratedImage, { ...options(host), props: { asset: first } });
        await flushPromises();
        expect(wrapper.get('img').attributes('src')).toBe('/original/first.png');
        await wrapper.get('img').trigger('load');
        await flushPromises();
        expect(host.preview).toHaveBeenLastCalledWith(first, 'bounded');
        expect(wrapper.get('img').attributes('src')).toBe('/preview/first.png');
        wrapper.unmount();
    });

    it('user keeps the original when its cached smaller copy fails to load', async () => {
        const host = api();
        const wrapper = mount(GeneratedImage, { ...options(host), props: { asset: first } });
        await flushPromises();
        await wrapper.get('img').trigger('load');
        await flushPromises();
        expect(wrapper.get('img').attributes('src')).toBe('/preview/first.png');
        await wrapper.get('img').trigger('error');
        await flushPromises();
        expect(wrapper.get('img').attributes('src')).toBe('/original/first.png');
        wrapper.unmount();
    });

    it('user still sees an image when its preferred source is unavailable', async () => {
        const host = api();
        host.preview.mockRejectedValueOnce(new Error('source unavailable'));
        const wrapper = mount(GeneratedImage, { ...options(host), props: { asset: first } });
        await flushPromises();
        expect(host.preview).toHaveBeenNthCalledWith(1, first, 'original');
        expect(host.preview).toHaveBeenNthCalledWith(2, first, 'bounded');
        expect(wrapper.get('img').attributes('src')).toBe('/preview/first.png');
        wrapper.unmount();
    });
});
