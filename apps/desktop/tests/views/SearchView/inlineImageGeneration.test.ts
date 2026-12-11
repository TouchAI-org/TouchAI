import '@tests/utils/attachmentFilesystem';

import { createAgentWindowFixture, network } from '@tests/utils/agentWindow';
import { installAttachmentFilesystem } from '@tests/utils/attachmentFilesystem';
import { createMainViewClients } from '@tests/utils/mainViewClients';
import { installSearchSurfaceBoundary } from '@tests/utils/searchSurface';
import { mockTauriCommand } from '@tests/utils/tauri';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, disposePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { t } from '@/i18n';
import { persistRefreshedModels } from '@/modules/models/metadata/refresh.io';
import SearchView from '@/views/SearchView/index.vue';

vi.mock('@tauri-apps/api/window', async () => {
    const { searchSurfaceWindow, searchSurfaceMonitor } =
        await import('@tests/utils/searchSurface');
    return {
        getCurrentWindow: () => searchSurfaceWindow,
        currentMonitor: async () => searchSurfaceMonitor,
    };
});

const rangeGeometry = Object.fromEntries(
    ['getBoundingClientRect', 'getClientRects'].map((name) => [
        name,
        Object.getOwnPropertyDescriptor(Range.prototype, name),
    ])
);
let wrapper: VueWrapper | undefined;
let fixture: ReturnType<typeof createAgentWindowFixture>;
let clients: ReturnType<typeof createMainViewClients>;
let pinia: ReturnType<typeof createPinia>;

beforeEach(async () => {
    vi.stubGlobal('CSS', { escape: (value: string) => value });
    installSearchSurfaceBoundary();
    Object.defineProperties(Range.prototype, {
        getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
        getClientRects: { configurable: true, value: () => [] },
    });
    vi.stubGlobal(
        'ResizeObserver',
        class {
            observe() {}
            unobserve() {}
            disconnect() {}
        }
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    mockTauriCommand('get_runtime_info', { isE2eTestMode: true });
    fixture = createAgentWindowFixture();
    installAttachmentFilesystem();
    await fixture.window.ready;
    await fixture.window.settings.initialize();
    await persistRefreshedModels({
        providerId: 1,
        models: [
            {
                id: 'qianai/gpt-image-2.6-sunburst',
                name: 'Image model',
                capabilities: { operations: { image: {} } },
            },
        ],
    });
    clients = createMainViewClients(fixture.window);
    pinia = createPinia();
});

afterEach(async () => {
    wrapper?.unmount();
    wrapper = undefined;
    clients?.dispose();
    await fixture?.window.dispose();
    await flushPromises();
    disposePinia(pinia);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    for (const [name, descriptor] of Object.entries(rangeGeometry)) {
        if (descriptor) Object.defineProperty(Range.prototype, name, descriptor);
        else Reflect.deleteProperty(Range.prototype, name);
    }
    document.body.replaceChildren();
});

describe('given an image model in the ordinary selector', () => {
    it('user selects an image model and presses Enter then sees one stable image canvas instead of a chat process', async () => {
        const pending = Promise.withResolvers<Response>();
        const urls: string[] = [];
        network.respondToGeneration = async (url) => {
            urls.push(url);
            return pending.promise;
        };
        try {
            wrapper = mount(SearchView, {
                attachTo: document.body,
                global: { plugins: [pinia], provide: clients.provide },
            });
            await flushPromises();
            await wrapper
                .get('[data-testid="search-view"]')
                .trigger('keydown', { key: 'm', code: 'KeyM', ctrlKey: true });
            await vi.waitFor(() =>
                expect(wrapper!.findAll('.model-dropdown-row').length).toBeGreaterThan(1)
            );
            await wrapper
                .findAll('.model-dropdown-row')
                .find((row) => row.text().includes('Image model'))!
                .trigger('click');
            const bridge = (
                window as unknown as { __TOUCHAI_E2E__: { setSearchQuery(text: string): void } }
            ).__TOUCHAI_E2E__;
            bridge.setSearchQuery('A beautiful kitten');
            await flushPromises();
            await wrapper
                .get('[contenteditable="true"]')
                .trigger('keydown', { key: 'Enter', code: 'Enter' });
            await vi.waitFor(() => expect(network.requests).toHaveLength(1));
            const canvas = wrapper.get('[data-image-generation-canvas]').element;
            expect(wrapper.get('[data-slot="image-generation"]').attributes('data-state')).toBe(
                'generating'
            );
            expect(wrapper.find('[data-slot="loading-dots"]').exists()).toBe(false);
            expect(wrapper.get('[data-image-controls] [role="status"]').classes()).toContain(
                'sr-only'
            );
            pending.resolve(
                Response.json({
                    data: [
                        {
                            b64_json:
                                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aE1sAAAAASUVORK5CYII=',
                        },
                    ],
                })
            );
            await vi.waitFor(() =>
                expect(wrapper!.find('[data-image-controls] img').exists()).toBe(true)
            );
            await wrapper.get('[data-image-controls] img').trigger('load');
            expect(wrapper.get('[data-image-generation-canvas]').element).toBe(canvas);
            expect(wrapper.get('[data-slot="image-generation"]').attributes('data-state')).toBe(
                'complete'
            );
            expect(wrapper.find('[data-testid="save-original"]').exists()).toBe(false);
            expect(urls).toEqual(['https://fixture.invalid/v1/images/generations']);
            expect(network.requests[0]).toMatchObject({
                model: 'qianai/gpt-image-2.6-sunburst',
                prompt: 'A beautiful kitten',
            });
            for (const field of ['messages', 'input', 'system', 'instructions', 'tools'])
                expect(network.requests[0]).not.toHaveProperty(field);
        } finally {
            pending.resolve(Response.json({}));
        }
    });

    it('user uses a generated result as a reference then sees it as an ordinary attachment tag in the editor', async () => {
        await persistRefreshedModels({
            providerId: 1,
            models: [
                {
                    id: 'qianai/gpt-image-2.6-sunburst',
                    name: 'Image model',
                    capabilities: { operations: { image: { imageModes: ['generate', 'edit'] } } },
                },
            ],
        });
        network.respondToGeneration = async () =>
            Response.json({
                data: [
                    {
                        b64_json:
                            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aE1sAAAAASUVORK5CYII=',
                    },
                ],
            });
        wrapper = mount(SearchView, {
            attachTo: document.body,
            global: { plugins: [pinia], provide: clients.provide },
        });
        await flushPromises();
        await wrapper
            .get('[data-testid="search-view"]')
            .trigger('keydown', { key: 'm', code: 'KeyM', ctrlKey: true });
        await vi.waitFor(() =>
            expect(wrapper!.findAll('.model-dropdown-row').length).toBeGreaterThan(1)
        );
        await wrapper
            .findAll('.model-dropdown-row')
            .find((row) => row.text().includes('Image model'))!
            .trigger('click');
        (
            window as unknown as { __TOUCHAI_E2E__: { setSearchQuery(text: string): void } }
        ).__TOUCHAI_E2E__.setSearchQuery('A beautiful kitten');
        await flushPromises();
        await wrapper
            .get('[contenteditable="true"]')
            .trigger('keydown', { key: 'Enter', code: 'Enter' });
        await vi.waitFor(() =>
            expect(wrapper!.find('[data-image-controls] img').exists()).toBe(true)
        );
        await wrapper.get('[data-image-controls] img').trigger('load');
        await wrapper.get('[data-image-controls]').trigger('focusin');

        await wrapper.get(`button[aria-label="${t('imageEdit.useReference')}"]`).trigger('click');

        await vi.waitFor(() =>
            expect(wrapper!.find('[contenteditable="true"] [data-attachment-tag]').exists()).toBe(
                true
            )
        );
        const tag = wrapper.get('[contenteditable="true"] [data-attachment-tag]');
        expect(tag.attributes('data-attachment-id')).toBeTruthy();
        expect(tag.find('img').exists()).toBe(true);
        expect(tag.get('[data-attachment-name]').text()).toBe(`${t('imageEdit.reference')}.png`);
    });
});
