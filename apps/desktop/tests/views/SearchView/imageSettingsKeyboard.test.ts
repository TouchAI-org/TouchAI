import { createAgentWindowFixture, network } from '@tests/utils/agentWindow';
import { installAttachmentFilesystem } from '@tests/utils/attachmentFilesystem';
import { createMainViewClients } from '@tests/utils/mainViewClients';
import { installSearchSurfaceBoundary } from '@tests/utils/searchSurface';
import { installSkillCommands } from '@tests/utils/skills';
import { getTauriInvokeCalls, mockTauriCommand } from '@tests/utils/tauri';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, disposePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import type { SessionMessage } from '@/app/api/agent/history';
import { persistRefreshedModels } from '@/modules/models/metadata/refresh.io';
import SearchBar from '@/views/SearchView/components/SearchBar/index.vue';
import SearchView from '@/views/SearchView/index.vue';

vi.mock('@tauri-apps/api/window', async () => {
    const { searchSurfaceMonitor, searchSurfaceWindow } =
        await import('@tests/utils/searchSurface');
    return {
        getCurrentWindow: () => searchSurfaceWindow,
        currentMonitor: async () => searchSurfaceMonitor,
    };
});

const imageModel = 'fixture-image';
const countControl = '[data-slot="result-panel"] [role="radiogroup"]';
const checkedCount = `${countControl} [role="radio"][aria-checked="true"]`;
const file = { name: 'kitten.png', path: 'D:/docs/kitten.png', source: 'file' } as const;
const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aE1sAAAAASUVORK5CYII=';
const rangeGeometry = Object.fromEntries(
    ['getBoundingClientRect', 'getClientRects'].map((name) => [
        name,
        Object.getOwnPropertyDescriptor(Range.prototype, name),
    ])
);

let wrapper: VueWrapper;
let pinia: ReturnType<typeof createPinia>;
let fixture: ReturnType<typeof createAgentWindowFixture>;
let clients: ReturnType<typeof createMainViewClients>;

beforeEach(async () => {
    pinia = createPinia();
    installSearchSurfaceBoundary();
    vi.stubGlobal('CSS', { escape: (value: string) => value });
    Object.defineProperties(Range.prototype, {
        getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
        getClientRects: { configurable: true, value: () => [] },
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    mockTauriCommand('get_runtime_info', { isE2eTestMode: true });
    mockTauriCommand('quick_search_get_status', { db_loaded: true, index_warmed: true });
    mockTauriCommand('quick_search_prepare_index', undefined);
    mockTauriCommand('quick_search_get_shortcut_icons', {});
    mockTauriCommand('quick_search_get_image_thumbnails', {});
    mockTauriCommand('quick_search_search_shortcuts', (payload) => {
        const { query } = payload as { query: string };
        const files = query === 'kit' ? [file] : [];
        return {
            shortcuts: [],
            files,
            total_files: files.length,
            total_results: files.length,
            next_offset: files.length,
        };
    });
    fixture = createAgentWindowFixture();
    installAttachmentFilesystem();
    installSkillCommands();
    await fixture.window.ready;
    await fixture.window.settings.initialize();
    await persistRefreshedModels({
        providerId: 1,
        models: [
            {
                id: imageModel,
                name: 'Image model',
                capabilities: {
                    operations: { image: { imageModes: ['generate', 'edit'], maxBatchSize: 3 } },
                },
            },
        ],
    });
    clients = createMainViewClients(fixture.window);
});

afterEach(async () => {
    wrapper?.unmount();
    clients?.dispose();
    await fixture?.window.dispose();
    await flushPromises();
    disposePinia(pinia);
    vi.unstubAllGlobals();
    for (const [name, descriptor] of Object.entries(rangeGeometry)) {
        if (descriptor) Object.defineProperty(Range.prototype, name, descriptor);
        else Reflect.deleteProperty(Range.prototype, name);
    }
    document.body.replaceChildren();
});

async function openComposer() {
    wrapper = mount(SearchView, {
        attachTo: document.body,
        global: { plugins: [pinia], provide: clients.provide },
    });
    await flushPromises();
    return wrapper.get<HTMLElement>('[data-testid="search-editor-host"] [contenteditable="true"]');
}

function getSearchTestBridge() {
    const { __TOUCHAI_E2E__: bridge } = window as Window & {
        __TOUCHAI_E2E__?: {
            setConversation(messages: SessionMessage[]): Promise<void>;
            setSearchQuery(text: string): void;
        };
    };
    if (!bridge) throw new Error('SearchView test bridge was not installed');
    return bridge;
}

async function chooseImageModel() {
    await wrapper.get('[data-testid="search-bar"] .logo-container button').trigger('click');
    const findModel = () =>
        wrapper.findAll('.model-dropdown-row').find((row) => row.text().includes('Image model'));
    await vi.waitFor(() => expect(findModel()).toBeDefined());
    await findModel()!.trigger('click');
    await flushPromises();
}

async function typeDraft(text: string) {
    const input = wrapper.getComponent(SearchBar);
    await input.vm.focus();
    input.vm.insertTextAtCursor(text);
    await flushPromises();
}

async function press(target: Element, key: string, init?: KeyboardEventInit) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    await flushPromises();
    return event;
}

function mockComposerGeometry(options: { card: DOMRect; composer: DOMRect; settings: DOMRect }) {
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (
        this: HTMLElement
    ) {
        if (this.matches('[data-testid="search-view-card"]')) return options.card;
        if (this.matches('[data-testid="search-bar"]')) return options.composer;
        if (this.matches('[data-image-settings-overlay]')) return options.settings;
        if (this.matches('[data-search-overlay-host]')) return new DOMRect(0, 0, 320, 300);
        return options.card;
    });
}

async function openModelDropdown() {
    await wrapper.get('[data-testid="search-bar"] .logo-container button').trigger('click');
    await vi.waitFor(() =>
        expect(wrapper.find('[data-search-overlay-host] .model-dropdown-row').exists()).toBe(true)
    );
}

describe('given the ordinary composer can select an image model', () => {
    it('user sees image count in the results panel when both a prompt and image model are present', async () => {
        await openComposer();
        await typeDraft('Draw a kitten');
        expect(wrapper.find(countControl).exists()).toBe(false);

        await chooseImageModel();
        expect(wrapper.get(countControl).isVisible()).toBe(true);
        expect(
            wrapper
                .get(countControl)
                .findAll('[role="radio"]')
                .map((option) => option.text())
        ).toEqual(['1', '2', '3']);
    });

    it('user sees no image settings when the prompt contains only spaces', async () => {
        await openComposer();
        await chooseImageModel();
        await typeDraft('   ');
        expect(wrapper.get(countControl).isVisible()).toBe(false);
    });

    it('user gets space for the image parameters when the compact window is limited to the editor height', async () => {
        const editor = await openComposer();
        await chooseImageModel();
        const heightLimit = () => getTauriInvokeCalls('set_search_window_min_size').at(-1)?.payload;
        await vi.waitFor(() => expect(heightLimit()).toMatchObject({ size: { maxHeight: 60 } }));

        await typeDraft('Draw a kitten');

        expect(wrapper.get(countControl).isVisible()).toBe(true);
        await vi.waitFor(() => expect(heightLimit()).toMatchObject({ size: { maxHeight: null } }));
        await press(editor.element, 'Escape');
        await vi.waitFor(() => expect(heightLimit()).toMatchObject({ size: { maxHeight: 60 } }));
    });

    it('user sees the image parameters below the composer while no conversation is open', async () => {
        await openComposer();
        await chooseImageModel();
        await typeDraft('Draw a kitten');

        const card = wrapper.get('[data-testid="search-view-card"]');
        const composer = wrapper.get('[data-testid="search-bar"]');
        const panel = wrapper.get('[data-testid="result-panel"]');
        const overlay = wrapper.get('[data-image-settings-overlay]');

        expect(card.classes()).toContain('search-view-container');
        expect(card.classes()).toContain('search-surface-elevated');
        expect(composer.classes()).not.toContain('search-view-composer-surface');
        expect(overlay.attributes('data-placement')).toBe('below');
        expect(
            composer.element.compareDocumentPosition(overlay.element) &
                Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        expect(panel.classes()).not.toContain('composer-panel');
        expect(panel.classes()).toContain('flex-1');
        expect(panel.classes()).not.toContain('mt-1.5');
        expect(panel.find('[data-slot="result-panel-footer"]').exists()).toBe(true);
        expect(wrapper.get('[data-slot="result-item"]').classes()).toContain('h-12');
    });

    it('user enters the parameters with Tab and returns to the same prompt with Escape', async () => {
        const editor = await openComposer();
        await chooseImageModel();
        await typeDraft('Draw a kitten');

        await press(editor.element, 'Tab');
        const count = wrapper.get(checkedCount);
        expect(document.activeElement).toBe(count.element);
        await press(count.element, 'Escape');

        expect(document.activeElement).toBe(editor.element);
        expect(wrapper.get(countControl).isVisible()).toBe(false);
        expect(editor.text()).toContain('Draw a kitten');
        await press(editor.element, 'Tab');
        expect(document.activeElement).toBe(wrapper.get(checkedCount).element);
    });

    it('user enters, adjusts and re-enters the image parameters with the arrow keys', async () => {
        const editor = await openComposer();
        await chooseImageModel();
        await typeDraft('Draw a kitten');
        const row = () => wrapper.get('[data-slot="result-item"]');

        expect(row().classes()).not.toContain('bg-row-active');

        await press(editor.element, 'ArrowDown');

        expect(document.activeElement).toBe(wrapper.get(checkedCount).element);
        expect(row().classes()).toContain('bg-row-active');

        await press(document.activeElement!, 'ArrowLeft');
        expect(wrapper.get(checkedCount).attributes('aria-label')).toBe('3');

        await press(document.activeElement!, 'ArrowRight');
        expect(wrapper.get(checkedCount).attributes('aria-label')).toBe('1');

        await press(document.activeElement!, 'Escape');
        expect(wrapper.get(countControl).isVisible()).toBe(false);
        expect(document.activeElement).toBe(editor.element);

        await press(editor.element, 'ArrowDown');

        expect(wrapper.get(countControl).isVisible()).toBe(true);
        expect(document.activeElement).toBe(wrapper.get(checkedCount).element);
        expect(row().classes()).toContain('bg-row-active');
    });

    it('user dismisses the visible parameters with Escape while keeping the prompt in the editor', async () => {
        const editor = await openComposer();
        await chooseImageModel();
        await typeDraft('Draw a kitten');
        expect(wrapper.get(countControl).isVisible()).toBe(true);

        await press(editor.element, 'Escape');

        expect(wrapper.get(countControl).isVisible()).toBe(false);
        expect(editor.text()).toContain('Draw a kitten');
        expect(document.activeElement).toBe(editor.element);
    });

    it('user returns from the first parameter row to the editor with ArrowUp', async () => {
        const editor = await openComposer();
        await chooseImageModel();
        await typeDraft('Draw a kitten');

        await press(editor.element, 'Tab');
        expect(document.activeElement).toBe(wrapper.get(checkedCount).element);
        expect(wrapper.get('[data-slot="result-item"]').classes()).toContain('bg-row-active');

        await press(document.activeElement!, 'ArrowUp');
        expect(document.activeElement).toBe(editor.element);
        expect(wrapper.get(countControl).isVisible()).toBe(true);
        expect(wrapper.get('[data-slot="result-item"]').classes()).not.toContain('bg-row-active');

        await press(editor.element, 'ArrowDown');
        expect(document.activeElement).toBe(wrapper.get(checkedCount).element);

        await press(document.activeElement!, 'ArrowDown');
        await press(document.activeElement!, 'ArrowDown');
        expect(document.activeElement).toBe(wrapper.get(checkedCount).element);

        await press(document.activeElement!, 'ArrowDown');
        expect(document.activeElement).toBe(wrapper.get(checkedCount).element);
        expect(wrapper.get(countControl).isVisible()).toBe(true);

        await press(document.activeElement!, 'ArrowUp');
        await press(document.activeElement!, 'ArrowUp');
        await press(document.activeElement!, 'ArrowUp');
        expect(document.activeElement).toBe(editor.element);
    });

    it('user stays in the editor when pressing ArrowUp while the parameters are visible', async () => {
        const editor = await openComposer();
        await chooseImageModel();
        await typeDraft('Draw a kitten');

        expect((await press(editor.element, 'ArrowUp')).defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(editor.element);

        await press(editor.element, 'ArrowUp', { repeat: true });
        expect(document.activeElement).toBe(editor.element);
        expect(wrapper.get(countControl).isVisible()).toBe(true);
        expect(editor.text()).toContain('Draw a kitten');

        await press(editor.element, 'ArrowDown');
        expect(document.activeElement).toBe(wrapper.get(checkedCount).element);
    });

    it('user sees the image parameters stay in place when the model picker opens', async () => {
        await openComposer();
        await chooseImageModel();
        await typeDraft('Draw a kitten');
        expect(wrapper.get(countControl).isVisible()).toBe(true);
        mockComposerGeometry({
            card: new DOMRect(100, 50, 750, 400),
            composer: new DOMRect(124, 66, 702, 60),
            settings: new DOMRect(124, 126, 702, 200),
        });

        await openModelDropdown();

        expect(wrapper.get(countControl).isVisible()).toBe(true);
        const host = wrapper.get<HTMLElement>('[data-search-overlay-host]').element;
        await vi.waitFor(() => expect(host.style.top).toBe('126px'));
        expect(host.style.left).toBe('100px');
        await vi.waitFor(() => {
            const calls = getTauriInvokeCalls('set_search_window_regions');
            const regions = (calls.at(-1)?.payload as { regions?: unknown[] } | undefined)?.regions;
            expect(regions).toHaveLength(3);
        });
        expect(getTauriInvokeCalls('hide_search_window')).toHaveLength(0);
    });

    it('user closes the model picker with Escape before focus moves while the image parameters stay visible', async () => {
        const editor = await openComposer();
        await chooseImageModel();
        await typeDraft('Draw a kitten');
        expect(wrapper.get(countControl).isVisible()).toBe(true);
        mockComposerGeometry({
            card: new DOMRect(100, 50, 750, 400),
            composer: new DOMRect(124, 66, 702, 60),
            settings: new DOMRect(124, 126, 702, 200),
        });

        await openModelDropdown();
        await press(editor.element, 'Escape');

        await vi.waitFor(() =>
            expect(wrapper.find('[data-search-overlay-host] .model-dropdown-row').exists()).toBe(
                false
            )
        );
        expect(wrapper.get(countControl).isVisible()).toBe(true);
    });

    it('user sees the image parameters stay in place when the session history opens', async () => {
        await openComposer();
        await chooseImageModel();
        await typeDraft('Draw a kitten');
        expect(wrapper.get(countControl).isVisible()).toBe(true);
        mockComposerGeometry({
            card: new DOMRect(100, 50, 750, 400),
            composer: new DOMRect(124, 66, 702, 60),
            settings: new DOMRect(124, 126, 702, 200),
        });

        await wrapper
            .get('[data-testid="search-view"]')
            .trigger('keydown', { key: 'h', code: 'KeyH', ctrlKey: true });
        await vi.waitFor(() =>
            expect(wrapper.find('[data-search-history-popover]').exists()).toBe(true)
        );

        expect(wrapper.get(countControl).isVisible()).toBe(true);
        const host = wrapper.get<HTMLElement>('[data-search-overlay-host]').element;
        await vi.waitFor(() => expect(host.style.top).toBe('126px'));
        expect(host.style.left).toBe('100px');
    });

    it('user sees the image parameters above the composer stay visible when the model picker opens in a conversation', async () => {
        await openComposer();
        await chooseImageModel();
        await getSearchTestBridge().setConversation([
            {
                id: 'existing-message',
                role: 'user',
                content: 'Existing conversation',
                parts: [{ id: 'text', type: 'text', content: 'Existing conversation' }],
                timestamp: 1,
            },
        ]);
        await typeDraft('Another kitten');
        expect(wrapper.get('[data-image-settings-overlay]').attributes('data-placement')).toBe(
            'above'
        );
        expect(wrapper.get(countControl).isVisible()).toBe(true);
        mockComposerGeometry({
            card: new DOMRect(100, 50, 750, 600),
            composer: new DOMRect(124, 566, 702, 60),
            settings: new DOMRect(124, 360, 702, 200),
        });

        await openModelDropdown();

        expect(wrapper.get(countControl).isVisible()).toBe(true);
        const host = wrapper.get<HTMLElement>('[data-search-overlay-host]').element;
        await vi.waitFor(() => expect(host.style.top).toBe('631px'));
        expect(host.style.left).toBe('100px');
    });

    it('user enters upward and exits downward while a conversation is visible', async () => {
        const editor = await openComposer();
        await chooseImageModel();
        await getSearchTestBridge().setConversation([
            {
                id: 'existing-message',
                role: 'user',
                content: 'Existing conversation',
                parts: [{ id: 'text', type: 'text', content: 'Existing conversation' }],
                timestamp: 1,
            },
        ]);
        await typeDraft('Another kitten');
        expect(wrapper.get('[data-testid="conversation-panel-host"]').isVisible()).toBe(true);
        expect(wrapper.get(countControl).isVisible()).toBe(true);

        const lastChecked = () =>
            wrapper.findAll(countControl).at(-1)!.get('[role="radio"][aria-checked="true"]');

        await press(editor.element, 'Tab');

        expect(document.activeElement).toBe(wrapper.get(checkedCount).element);
        await press(document.activeElement!, 'ArrowUp');

        expect(document.activeElement).toBe(wrapper.get(checkedCount).element);
        expect(wrapper.get(countControl).isVisible()).toBe(true);
        await press(editor.element, 'ArrowUp');
        expect(document.activeElement).toBe(lastChecked().element);

        await press(document.activeElement!, 'ArrowDown');
        expect(document.activeElement).toBe(editor.element);
        await press(document.activeElement!, 'Escape');
        expect(document.activeElement).toBe(editor.element);
        expect(wrapper.get(countControl).isVisible()).toBe(false);

        await press(editor.element, 'ArrowUp');
        expect(wrapper.get(countControl).isVisible()).toBe(true);
        expect(document.activeElement).toBe(lastChecked().element);
        expect(wrapper.get('[data-testid="search-view-card"]').classes()).toContain(
            'search-surface-elevated'
        );
        expect(wrapper.get('[data-image-settings-overlay]').attributes('data-placement')).toBe(
            'above'
        );
        expect(wrapper.get('[data-testid="result-panel"]').classes()).toContain('composer-panel');
        expect(
            wrapper
                .get('[data-testid="result-panel"]')
                .find('[data-slot="result-panel-footer"]')
                .exists()
        ).toBe(false);
    });

    it('user submits the prompt and chosen count with plain Enter from the editor', async () => {
        const editor = await openComposer();
        await chooseImageModel();
        await typeDraft('Draw a kitten');
        await wrapper.get(`${countControl} [role="radio"][aria-label="2"]`).trigger('click');
        network.replies.push(Response.json({ data: [{ b64_json: png }, { b64_json: png }] }));

        await press(editor.element, 'Enter');

        await vi.waitFor(() => {
            expect(network.requests).toEqual([
                expect.objectContaining({ model: imageModel, n: 2 }),
            ]);
            expect(network.requests[0]?.prompt).toBe('Draw a kitten');
            expect(network.requests[0]?.prompt).not.toContain('[Image settings');
            expect(wrapper.get('[data-testid="user-message-bubble"]').text()).toContain(
                '比例自动，质量自动，数量2张。'
            );
        });
    });

    it('user keeps Chinese composition in the editor when pressing Tab, Escape or Enter during composition', async () => {
        const editor = await openComposer();
        await chooseImageModel();
        await typeDraft('画一只猫');
        expect(wrapper.get(countControl).isVisible()).toBe(true);

        await editor.trigger('compositionstart');
        for (const key of ['Enter', 'Escape', 'Tab']) {
            expect((await press(editor.element, key)).defaultPrevented, key).toBe(false);
        }
        expect(document.activeElement).toBe(editor.element);
        expect(wrapper.get(countControl).isVisible()).toBe(true);
        expect(editor.text()).toContain('画一只猫');
        expect(network.requests).toEqual([]);

        await editor.trigger('compositionend', { data: '猫' });
        expect((await press(editor.element, 'Enter', { keyCode: 229 })).defaultPrevented).toBe(
            false
        );
        expect((await press(editor.element, 'Tab', { isComposing: true })).defaultPrevented).toBe(
            false
        );
        expect(network.requests).toEqual([]);
        await press(editor.element, 'Tab');
        expect(document.activeElement).toBe(wrapper.get(checkedCount).element);
    });

    it.each(['Tab', 'Enter'])(
        'user completes the file reference with %s and stays in the image prompt',
        async (key) => {
            const editor = await openComposer();
            await chooseImageModel();
            await typeDraft('Draw from');
            expect(wrapper.get(countControl).isVisible()).toBe(true);
            await typeDraft(' @kit');
            await vi.waitFor(() => {
                const result = wrapper.get('[data-testid="quick-search-panel"] [role="option"]');
                expect(result.isVisible()).toBe(true);
                expect(result.text()).toContain(file.name);
            });
            expect(wrapper.get(countControl).isVisible()).toBe(false);

            await press(editor.element, key);
            if (key === 'Tab') await press(editor.element, 'Tab', { repeat: true });

            expect(editor.findAll('[data-attachment-tag]').map((tag) => tag.text())).toEqual([
                file.name,
            ]);
            expect(document.activeElement).toBe(editor.element);
            expect(network.requests).toEqual([]);
        }
    );

    it('user sends a plain image prompt with Enter as the highlighted file results fold away', async () => {
        const editor = await openComposer();
        await chooseImageModel();
        await typeDraft('Draw a kitten @kit');
        await vi.waitFor(() =>
            expect(
                wrapper.get('[data-testid="quick-search-panel"] [role="option"]').text()
            ).toContain(file.name)
        );
        await press(editor.element, 'ArrowDown');
        expect(wrapper.get('[role="option"][aria-selected="true"]').text()).toContain(file.name);

        getSearchTestBridge().setSearchQuery('Draw a kitten');
        await nextTick();
        expect(wrapper.get(countControl).isVisible()).toBe(true);
        network.replies.push(Response.json({ data: [{ b64_json: png }] }));
        await press(editor.element, 'Enter');

        await vi.waitFor(() =>
            expect(network.requests).toEqual([
                expect.objectContaining({ model: imageModel, prompt: 'Draw a kitten' }),
            ])
        );
    });

    it.each(['Tab', 'Enter'])(
        'user completes the skill with %s and stays in the image prompt',
        async (key) => {
            const editor = await openComposer();
            await chooseImageModel();
            await typeDraft('Draw a kitten');
            expect(wrapper.get(countControl).isVisible()).toBe(true);
            await typeDraft(' /sum');
            await vi.waitFor(() =>
                expect(
                    wrapper.get('[data-testid="skill-picker-panel"] [role="option"]').text()
                ).toContain('summary')
            );
            expect(wrapper.get(countControl).isVisible()).toBe(false);

            await press(editor.element, key);

            expect(editor.get('[data-skill-tag]').text()).toBe('summary');
            expect(document.activeElement).toBe(editor.element);
            expect(network.requests).toEqual([]);
        }
    );
});
