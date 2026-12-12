import { useTestPrivacyWindow } from '@tests/utils/privacyWindow';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SessionMessage } from '@/app/api/agent/history';
import {
    type ModelAssetReference,
    type ModelOperationsApi,
    modelOperationsKey,
} from '@/app/api/models/operations';
import { getLocale, setLocale, t } from '@/i18n';
import AssistantMessage from '@/views/SearchView/components/ConversationPanel/components/AssistantMessage.vue';

useTestPrivacyWindow();

const assets = [
    { key: 'first', name: 'first.png', mediaType: 'image/png', size: 8 },
    { key: 'second', name: 'second.png', mediaType: 'image/png', size: 12 },
    { key: 'third', name: 'third.png', mediaType: 'image/png', size: 16 },
] as const;
let wrapper: VueWrapper | undefined;
let locale: ReturnType<typeof getLocale>;

beforeEach(() => {
    locale = getLocale();
    setLocale('en-US');
    vi.stubGlobal('matchMedia', () => ({
        matches: true,
        addEventListener() {},
        removeEventListener() {},
    }));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(async () => {
    wrapper?.unmount();
    wrapper = undefined;
    document.body.replaceChildren();
    await flushPromises();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    setLocale(locale);
});

async function renderMessage(message: SessionMessage, options: { load?: boolean } = {}) {
    const operations = {
        preview: async (asset: ModelAssetReference, variant = 'bounded') =>
            `/${variant}/${asset.key}.png`,
        copyOriginal: vi.fn<ModelOperationsApi['copyOriginal']>(async () => {}),
        saveOriginal: vi.fn<ModelOperationsApi['saveOriginal']>(async () => true),
    } satisfies Pick<ModelOperationsApi, 'preview' | 'copyOriginal' | 'saveOriginal'>;
    const view = mount(AssistantMessage, {
        props: { message },
        attrs: { 'data-message-id': message.id },
        attachTo: document.body,
        global: { provide: { [modelOperationsKey as symbol]: operations } },
    });
    wrapper = view;
    await flushPromises();
    if (options.load !== false) {
        for (const image of view.findAll('[data-image-controls] img')) await image.trigger('load');
    }
    return view;
}

function completedMessage(images: readonly ModelAssetReference[]): SessionMessage {
    return {
        id: 'generated-images',
        role: 'assistant',
        content: '',
        timestamp: 1,
        parts: images.map((asset, index) => ({
            id: `image-${index}`,
            type: 'image',
            asset,
        })),
    };
}

describe('given one generated image in an assistant reply', () => {
    it('user sees the same scrim toolbar as a grid image instead of a second action row', async () => {
        vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(1024);
        vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(1024);

        const view = await renderMessage(completedMessage([assets[0]]));

        expect(view.findAll('[data-image-grid-cell]')).toHaveLength(0);
        expect(view.findAll('[data-image-resolution-badge]')).toHaveLength(0);
        expect(view.get('[data-image-overlay-toolbar] [data-image-resolution]').text()).toBe(
            '1024 × 1024'
        );
        expect(
            view
                .get('[data-image-overlay-actions]')
                .find('button[aria-label="Copy image"]')
                .exists()
        ).toBe(true);
        expect(
            view
                .get('[data-image-overlay-actions]')
                .find('button[aria-label="Export original"]')
                .exists()
        ).toBe(true);
    });
});

describe('given multiple generated images in one assistant reply', () => {
    it('user sees two images in a two-column grid with an action toolbar on each image', async () => {
        const view = await renderMessage(completedMessage(assets.slice(0, 2)));

        const grid = view.get('[data-generated-image-grid]');
        expect(grid.attributes('data-count')).toBe('2');
        expect(grid.attributes('data-columns')).toBe('2');
        expect(view.findAll('[data-image-grid-cell]')).toHaveLength(2);
        expect(view.findAll('[data-image-overlay-toolbar]')).toHaveLength(2);
        expect(view.find('[data-image-grid-cell] button[aria-label="Copy image"]').exists()).toBe(
            true
        );
    });

    it('user sees three images in a three-column grid', async () => {
        const view = await renderMessage(completedMessage(assets));

        expect(view.get('[data-generated-image-grid]').attributes('data-count')).toBe('3');
        expect(view.get('[data-generated-image-grid]').attributes('data-columns')).toBe('3');
        expect(view.findAll('[data-image-grid-cell]')).toHaveLength(3);
    });

    it('user sees separated images without grid rules between them', async () => {
        const view = await renderMessage(completedMessage(assets.slice(0, 2)));

        const grid = view.get('[data-generated-image-grid]');
        expect(grid.classes()).toContain('gap-2');
        expect(grid.classes()).not.toContain('gap-px');
        expect(grid.classes()).not.toContain('border');
        expect(grid.classes()).not.toContain('bg-hairline');
        for (const cell of grid.findAll(':scope > div')) {
            expect(cell.classes()).not.toContain('bg-background');
        }
    });

    it('user waiting for four images sees a three-card deck with the count on the front', async () => {
        await renderMessage({
            id: 'generating-images',
            role: 'assistant',
            content: '',
            timestamp: 1,
            parts: [],
            isStreaming: true,
            runStatus: 'running',
            imageGeneration: 'generating',
            imageGenerationCount: 4,
        });

        const stack = wrapper!.get('[data-image-generation-stack]');
        const layers = stack.findAll('[data-image-generation-stack-layer]');
        expect(layers, 'the deck stops at three cards').toHaveLength(3);
        expect(
            layers[0]!.find('[data-slot="image-generation"][data-state="generating"]').exists(),
            'the front card runs the loading animation'
        ).toBe(true);
        for (const layer of layers.slice(1)) {
            expect(
                layer.find('[data-slot="image-generation"]').exists(),
                'a back card shows only its edge'
            ).toBe(false);
            expect(layer.attributes('style')).not.toContain('rotate');
        }
        expect(layers[0]!.attributes('aria-hidden')).toBeUndefined();
        for (const layer of layers.slice(1)) {
            expect(layer.attributes('aria-hidden')).toBe('true');
        }
        expect(stack.classes()).not.toContain('mx-auto');
        expect(stack.classes()).toContain('w-80');
        expect(stack.get('[data-image-generation-count]').text()).toBe('4');
        expect(wrapper!.find('[data-generated-image-grid]').exists()).toBe(false);
        expect(wrapper!.text()).toContain(t('imageGeneration.generating'));
    });

    it('user sees the grid reserve cells for images that have not arrived yet', async () => {
        const view = await renderMessage({
            id: 'partial-images',
            role: 'assistant',
            content: '',
            timestamp: 1,
            parts: [{ id: 'image-0', type: 'image', asset: assets[0] }],
            isStreaming: true,
            runStatus: 'running',
            imageGeneration: 'generating',
            imageGenerationCount: 3,
        });

        expect(view.get('[data-generated-image-grid]').attributes('data-count')).toBe('3');
        expect(view.findAll('[data-image-grid-cell]')).toHaveLength(1);
        expect(view.findAll('[data-slot="image-generation"][data-state="generating"]').length).toBe(
            2
        );
    });

    it('user sees image dimensions in the hover toolbar rather than a second badge', async () => {
        vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(1024);
        vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(1024);

        const view = await renderMessage(completedMessage(assets.slice(0, 2)));

        expect(view.findAll('[data-image-resolution-badge]')).toHaveLength(0);
        const resolutions = view.findAll('[data-image-overlay-toolbar] [data-image-resolution]');
        expect(resolutions).toHaveLength(2);
        expect(resolutions[0]!.text()).toBe('1024 × 1024');
    });

    it('user sees dimensions at the top and evenly spread actions at the bottom of an image', async () => {
        vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(1024);
        vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(1024);

        const view = await renderMessage(completedMessage(assets.slice(0, 2)));

        const toolbar = view.get('[data-image-overlay-toolbar]');
        expect(toolbar.find('[data-image-overlay-scrim="top"]').exists()).toBe(true);
        expect(toolbar.find('[data-image-overlay-scrim="bottom"]').exists()).toBe(true);
        expect(toolbar.get('[data-image-resolution]').classes()).toContain('top-2.5');
        expect(toolbar.get('[data-image-overlay-actions]').classes()).toContain('justify-around');
    });

    it('user opens a saved image without a generating placeholder', async () => {
        const view = await renderMessage(completedMessage([assets[0]]), { load: false });

        expect(view.find('[data-image-loading]').exists()).toBe(false);
        expect(view.get('[data-slot="image-generation"]').attributes('aria-busy')).toBe('false');
    });
});
