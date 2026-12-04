import { deferred } from '@tests/utils/productAnalytics';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    type ModelAssetReference,
    type ModelOperationsApi,
    modelOperationsKey,
} from '@/app/api/models/operations';
import { setLocale } from '@/i18n';
import GeneratedImage from '@/views/SearchView/components/GeneratedImage.vue';
import ImageGenerationPanel from '@/views/SearchView/components/ImageGenerationPanel.vue';

const first = { key: 'first', mediaType: 'image/png', size: 8, name: 'first.png' };
const second = { ...first, key: 'second', name: 'second.png' };
const result = { requestedModel: 'raster', usage: {}, warnings: [] };
const api = () => ({
    image: vi.fn<ModelOperationsApi['image']>(),
    preview: vi.fn(async (asset: ModelAssetReference) => `/original/${asset.name}`),
    saveOriginal: vi.fn<ModelOperationsApi['saveOriginal']>(async () => true),
});
const options = (host: ReturnType<typeof api>) => ({
    attachTo: document.body,
    global: { provide: { [modelOperationsKey as symbol]: host } },
});
afterEach(() => {
    document.body.replaceChildren();
});

describe('given the image composer in the main window', () => {
    it('user sees only the new image when a cancelled request returns after a retry', async () => {
        setLocale('en-US');
        const host = api();
        const late = deferred<Awaited<ReturnType<ModelOperationsApi['image']>>>();
        host.image
            .mockReturnValueOnce(late.promise)
            .mockResolvedValueOnce({ ...result, images: [second] });
        const wrapper = mount(ImageGenerationPanel, options(host));
        await wrapper.get('input').setValue('Draw a folded page');
        await wrapper.get('form').trigger('submit');
        expect(wrapper.get('[role="status"]').text()).toContain('Generating');
        const signal = host.image.mock.calls[0]![0].signal!;
        await wrapper.get('[data-testid="cancel-generation"]').trigger('click');
        expect(signal.aborted).toBe(true);
        await wrapper.get('form').trigger('submit');
        await flushPromises();
        late.resolve({ ...result, images: [first] });
        await flushPromises();
        expect(wrapper.get('img').attributes('src')).toBe('/original/second.png');
        await wrapper.get('[data-testid="save-original"]').trigger('click');
        expect(host.saveOriginal).toHaveBeenCalledWith(second);
        wrapper.unmount();
    });

    it('user can configure a missing image model and close without losing a chat draft', async () => {
        setLocale('en-US');
        const host = api();
        host.image.mockRejectedValue(Object.assign(new Error(), { code: 'INVALID_CONFIG' }));
        const wrapper = mount(ImageGenerationPanel, options(host));
        expect(wrapper.get('[type="submit"]').attributes('disabled')).toBeDefined();
        await wrapper.get('input').setValue('A green leaf');
        await wrapper.get('form').trigger('submit');
        await flushPromises();
        expect(wrapper.get('[role="alert"]').text()).toContain('image model');
        expect(wrapper.get('input').element.value).toBe('A green leaf');
        await wrapper.get('input').trigger('keydown', { key: 'Escape' });
        expect(wrapper.emitted('close')).toHaveLength(1);
        wrapper.unmount();
    });
});

describe('given an original image from either output surface', () => {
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
        await reopened.get('[data-testid="save-original"]').trigger('click');
        expect(host.saveOriginal).toHaveBeenCalledWith(first);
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
        await wrapper.get('button').trigger('click');
        await flushPromises();
        expect(wrapper.get('img').attributes('src')).toBe('/original/first.png');
        wrapper.unmount();
    });

    it('user can enlarge the preview and dismiss export while keeping the image', async () => {
        setLocale('en-US');
        const host = api();
        host.saveOriginal.mockResolvedValue(false);
        const wrapper = mount(GeneratedImage, { ...options(host), props: { asset: first } });
        await flushPromises();
        const preview = wrapper.get('button[aria-expanded]');
        await preview.trigger('click');
        expect(preview.attributes('aria-expanded')).toBe('true');
        await wrapper.get('[data-testid="save-original"]').trigger('click');
        await flushPromises();
        expect(wrapper.get('img').attributes('src')).toBe('/original/first.png');
        expect(wrapper.find('[role="alert"]').exists()).toBe(false);
        wrapper.unmount();
    });

    it('user can retry a missing original and see an export error without losing its preview', async () => {
        setLocale('en-US');
        const host = api();
        host.preview.mockRejectedValueOnce(new Error('local path'));
        host.saveOriginal.mockRejectedValueOnce(new Error('private destination'));
        const wrapper = mount(GeneratedImage, { ...options(host), props: { asset: first } });
        await flushPromises();
        expect(wrapper.get('[role="status"]').text()).toContain('unavailable');
        await wrapper.get('button').trigger('click');
        await flushPromises();
        await wrapper.get('[data-testid="save-original"]').trigger('click');
        await flushPromises();
        expect(wrapper.get('[role="alert"]').text()).not.toContain('private destination');
        expect(wrapper.get('img').attributes('src')).toBe('/original/first.png');
        wrapper.unmount();
    });
});
