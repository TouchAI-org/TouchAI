import { closeTestDatabases } from '@tests/database/sqliteHarness';
import { mountComposable } from '@tests/utils/composables';
import { createTestSearchHost } from '@tests/utils/searchHost';
import { createSettingsWindowFixture } from '@tests/utils/settingsWindow';
import { getTauriInvokeCalls, mockTauriCommand } from '@tests/utils/tauri';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, ref } from 'vue';

import { type KnowledgeReadResult, searchApiKey } from '@/app/api/search/queries';
import { settingsApiKey } from '@/app/api/settings/preferences';
import { setLocale } from '@/i18n';
import QuickSearchPanel from '@/views/SearchView/components/QuickSearchPanel/index.vue';
import {
    useSearchKeyboard,
    useSearchPageController,
} from '@/views/SearchView/composables/useSearchPage';
import type { QuickSearchHandle } from '@/views/SearchView/types';

enableAutoUnmount(afterEach);

let preferences: ReturnType<typeof createSettingsWindowFixture>;
let card: HTMLDivElement;
let editor: HTMLInputElement;
let cardWidth: number;
let notifyResize: () => void;
const keyboardCleanups: (() => void)[] = [];

function saved(id = 'first'): KnowledgeReadResult {
    return {
        id,
        title: `${id} saved reply`,
        openUrl: `https://linux.do/t/123/${id === 'first' ? 1 : 2}`,
        siteInstance: 'linux.do',
        author: 'Original author',
        body: `${id} original passage`,
        note: 'My independent note',
        contentHash: `hash-${id}`,
        coverage: 'excerpt',
        selectorKind: 'post',
        selectorValue: id,
        savedAt: '2026-12-01T00:00:00.000Z',
    };
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => (resolve = done));
    return { promise, resolve };
}

beforeEach(async () => {
    preferences = createSettingsWindowFixture();
    await preferences.initialize();
    setLocale('en-US');
    cardWidth = 750;
    const observers = new Set<ResizeObserverCallback>();
    vi.stubGlobal(
        'ResizeObserver',
        class {
            constructor(private readonly callback: ResizeObserverCallback) {}
            observe() {
                observers.add(this.callback);
            }
            disconnect() {
                observers.delete(this.callback);
            }
            unobserve() {
                this.disconnect();
            }
        }
    );
    notifyResize = () => {
        for (const observer of observers) observer([], {} as ResizeObserver);
        window.dispatchEvent(new Event('resize'));
    };
    card = document.createElement('div');
    card.dataset.testid = 'search-view-card';
    Object.defineProperty(card, 'clientWidth', { get: () => cardWidth });
    Object.defineProperty(card, 'offsetWidth', { get: () => cardWidth });
    card.getBoundingClientRect = () => new DOMRect(0, 0, cardWidth, 384);
    editor = document.createElement('input');
    editor.dataset.testid = 'search-bar';
    editor.value = 'before @saved after';
    card.append(editor);
    document.body.append(card);
    editor.focus();
    mockTauriCommand('database_query', { rows: [], rowsAffected: 0, lastInsertId: null });
    mockTauriCommand('quick_search_prepare_index', undefined);
    mockTauriCommand('quick_search_get_status', { db_loaded: true, index_warmed: true });
    mockTauriCommand('quick_search_get_shortcut_icons', {});
    mockTauriCommand('quick_search_get_image_thumbnails', {});
    mockTauriCommand('quick_search_search_shortcuts', {
        shortcuts: [],
        files: [],
        total_files: 0,
        total_results: 0,
        next_offset: 0,
    });
});

afterEach(() => {
    keyboardCleanups.splice(0).forEach((cleanup) => cleanup());
    preferences.dispose();
    closeTestDatabases();
    card.remove();
    vi.unstubAllGlobals();
});

async function openKnowledge(
    read: (id: string) => Promise<KnowledgeReadResult | null> = async (id) => saved(id),
    compact = false
) {
    const host = createTestSearchHost({
        knowledge: {
            async search() {
                return [saved('first'), saved('second')];
            },
        },
        readKnowledge: read,
    });
    const wrapper = mount(QuickSearchPanel, {
        props: { open: true, searchQuery: 'saved', compact, referenceMode: compact },
        global: {
            plugins: [createPinia()],
            provide: {
                [searchApiKey as symbol]: host.api,
                [settingsApiKey as symbol]: preferences.window.api,
            },
        },
        attachTo: card,
    });
    wrapper.vm.open();
    await flushPromises();
    notifyResize();
    if (!wrapper.vm.getHighlightedItem()) wrapper.vm.moveSelection('down');
    await flushPromises();
    return wrapper;
}

async function press(target: Element, key: string, init: KeyboardEventInit = {}) {
    target.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
    );
    await flushPromises();
}

async function installWindowKeyboard(panel: QuickSearchHandle) {
    const sent: string[] = [];
    const query = ref('Keep this draft');
    const mounted = await mountComposable(
        () => {
            const controller = useSearchPageController({
                searchBar: ref(undefined),
                quickSearchPanel: ref(panel),
                quickSearchOpen: ref(true),
                conversationPanel: ref(undefined),
            });
            useSearchKeyboard({
                viewReady: ref(true),
                queryText: query,
                attachments: ref([]),
                cursorContext: ref({
                    isMultiLine: false,
                    cursorAtStart: false,
                    cursorAtTextStart: false,
                    cursorAtEnd: true,
                }),
                modelOverride: ref({ modelId: null, providerId: null }),
                modelDropdownState: ref({ isOpen: false }),
                controller,
                sessionHistory: ref([]),
                pendingRequest: ref(null),
                isLoading: ref(false),
                pendingToolApproval: ref(null),
                approvePendingToolApproval: () => false,
                rejectPendingToolApproval: () => false,
                promptPendingToolApprovalAttention: () => {},
                getActiveOverlaySurface: () => null,
                isQuickSearchOpen: computed(() => true),
                shouldTriggerQuickSearch: () => true,
                sessionHistoryOverlayOpen: ref(false),
                hideAllOverlays: async () => {},
                hideSearchWindow: async () => {},
                navigateInputHistory: () => 'ignored',
                closeModelDropdown: async () => {},
                toggleWindowMaximize: async () => {},
                handleSubmit: async (text) => {
                    sent.push(text);
                },
                clearAll: () => {
                    query.value = '';
                },
                cancelRequest: () => {},
                clearSession: () => {},
            });
        },
        (app) => app.use(createPinia())
    );
    keyboardCleanups.push(mounted.unmount);
    return { sent, query };
}

describe('given saved replies in the search card', () => {
    it('user reads, opens and returns with the window keyboard router active and never sends or clears the draft', async () => {
        const wrapper = await openKnowledge();
        const { sent, query } = await installWindowKeyboard(wrapper.vm);
        await press(editor, 'Enter');
        expect(wrapper.get('[data-testid="knowledge-reader"]').attributes('data-mode')).toBe(
            'full'
        );
        const reader = wrapper.get('[data-testid="knowledge-reader"]').element;
        await press(reader, 'Enter', { ctrlKey: true });
        await press(reader, 'Enter');
        expect(getTauriInvokeCalls('plugin:opener|open_url')).toHaveLength(1);
        await press(reader, 'Escape');
        expect(wrapper.vm.getHighlightedItem()?.result.id).toBe('first');
        expect(document.activeElement).toBe(editor);
        expect(sent).toEqual([]);
        expect(query.value).toBe('Keep this draft');
    });

    it('user references a reply from the draft while the window router is active and receives only a citation', async () => {
        const wrapper = await openKnowledge(undefined, true);
        const { sent } = await installWindowKeyboard(wrapper.vm);
        await press(editor, 'Tab');
        expect(wrapper.emitted('knowledgeReference')).toEqual([[saved()]]);
        expect(sent).toEqual([]);
    });
    it.each([false, true])(
        'user highlights a reply in a wide card and reads beside the results without losing the draft focus (compact %s)',
        async (compact) => {
            const wrapper = await openKnowledge(undefined, compact);
            const reader = wrapper.get('[data-testid="knowledge-reader"]');
            expect(reader.attributes('data-mode')).toBe('split');
            expect(reader.text()).toContain('first original passage');
            expect(reader.text()).toContain('Original author');
            expect(reader.text()).toContain('Saved excerpt');
            expect(document.activeElement).toBe(editor);
            expect(getTauriInvokeCalls('plugin:opener|open_url')).toHaveLength(0);
        }
    );

    it('user retains the split reader when a wide search card is visually scaled', async () => {
        card.getBoundingClientRect = () => new DOMRect(0, 0, cardWidth / 2, 384);

        const wrapper = await openKnowledge();

        expect(wrapper.get('[data-testid="knowledge-reader"]').attributes('data-mode')).toBe(
            'split'
        );
    });

    it('user highlights or clicks a reply below 640 pixels and only sees the list until pressing Enter', async () => {
        cardWidth = 639;
        const wrapper = await openKnowledge();
        expect(wrapper.find('[data-testid="knowledge-reader"]').exists()).toBe(false);
        await wrapper.findAll('[data-slot="result-item"]')[0]!.trigger('click');
        expect(wrapper.find('[data-testid="knowledge-reader"]').exists()).toBe(false);
        await wrapper.vm.openHighlightedItem();
        await flushPromises();
        expect(wrapper.get('[data-testid="knowledge-reader"]').attributes('data-mode')).toBe(
            'full'
        );
        expect(getTauriInvokeCalls('plugin:opener|open_url')).toHaveLength(0);
        cardWidth = 640;
        notifyResize();
        await press(wrapper.get('[data-testid="knowledge-reader"]').element, 'Escape');
        expect(wrapper.get('[data-testid="knowledge-reader"]').attributes('data-mode')).toBe(
            'split'
        );
        expect(wrapper.vm.getHighlightedItem()?.result.id).toBe('first');
    });

    it('user returns from full reading to the same row, scroll position and focused draft', async () => {
        const wrapper = await openKnowledge();
        const viewport = wrapper.get('[data-slot="result-panel-viewport"]').element;
        viewport.scrollTop = 84;
        await wrapper.vm.openHighlightedItem();
        await flushPromises();
        const reader = wrapper.get('[data-testid="knowledge-reader"]');
        expect(reader.attributes('data-mode')).toBe('full');
        expect(document.activeElement).toBe(reader.element);
        expect(viewport.hasAttribute('inert')).toBe(true);
        await press(reader.element, 'Escape');
        expect(viewport.scrollTop).toBe(84);
        expect(document.activeElement).toBe(editor);
        expect(editor.value).toBe('before @saved after');
        expect(wrapper.vm.getHighlightedItem()?.result.id).toBe('first');
    });

    it('user expands with the preview button and returns to the draft instead of a removed control', async () => {
        const wrapper = await openKnowledge();
        const button = wrapper.get('[data-testid="knowledge-reader"] footer button');
        (button.element as HTMLElement).focus();
        await button.trigger('click');
        await flushPromises();
        await press(wrapper.get('[data-testid="knowledge-reader"]').element, 'Escape');
        expect(document.activeElement).toBe(editor);
    });

    it('user presses Enter again on the body and opens the source once while held, modified and IME keys do nothing', async () => {
        const wrapper = await openKnowledge();
        await wrapper.vm.openHighlightedItem();
        await flushPromises();
        const reader = wrapper.get('[data-testid="knowledge-reader"]').element;
        for (const init of [
            { repeat: true },
            { isComposing: true },
            { keyCode: 229 },
            { ctrlKey: true },
            { shiftKey: true },
            { altKey: true },
        ]) {
            await press(reader, 'Enter', init);
        }
        expect(getTauriInvokeCalls('plugin:opener|open_url')).toHaveLength(0);
        await press(reader, 'Enter');
        expect(getTauriInvokeCalls('plugin:opener|open_url').map((call) => call.payload)).toEqual([
            expect.objectContaining({ url: saved().openUrl }),
        ]);
    });

    it('user switches replies before a slow read returns and never sees the old passage', async () => {
        const first = deferred<KnowledgeReadResult | null>();
        const wrapper = await openKnowledge(async (id) =>
            id === 'first' ? first.promise : saved(id)
        );
        wrapper.vm.moveSelection('down');
        await flushPromises();
        first.resolve(saved());
        await flushPromises();
        expect(wrapper.get('[data-testid="knowledge-reader"]').text()).toContain(
            'second original passage'
        );
        expect(wrapper.text()).not.toContain('first original passage');
    });

    it.each(['close', 'disable', 'handoff', 'query'] as const)(
        'user leaves a pending read through %s and never gets a late reader',
        async (action) => {
            cardWidth = 420;
            const pending = deferred<KnowledgeReadResult | null>();
            const wrapper = await openKnowledge(async () => pending.promise);
            const opening = wrapper.vm.openHighlightedItem();
            if (action === 'close') await wrapper.setProps({ open: false });
            if (action === 'disable') await wrapper.setProps({ enabled: false });
            if (action === 'handoff') await wrapper.setProps({ handoff: true });
            if (action === 'query') {
                await wrapper.setProps({ searchQuery: 'different' });
                await wrapper.setProps({ searchQuery: 'saved' });
            }
            pending.resolve(saved());
            await opening;
            await flushPromises();
            expect(document.querySelector('[data-testid="knowledge-reader"]')).toBeNull();
            expect(wrapper.emitted('knowledgeReference')).toBeUndefined();
        }
    );

    it('user presses Tab on a highlighted reply and receives one citation without sending or opening the source', async () => {
        const wrapper = await openKnowledge(undefined, true);
        await press(editor, 'Tab');
        expect(wrapper.emitted('knowledgeReference')).toEqual([[saved()]]);
        expect(getTauriInvokeCalls('plugin:opener|open_url')).toHaveLength(0);
    });

    it('user changes selection during citation validation and receives no late citation', async () => {
        const pending = deferred<KnowledgeReadResult | null>();
        let validating = false;
        const wrapper = await openKnowledge(async (id) =>
            validating ? pending.promise : saved(id)
        );
        await wrapper.vm.openHighlightedItem();
        await flushPromises();
        validating = true;
        await press(wrapper.get('[data-testid="knowledge-reader"]').element, 'Tab');
        wrapper.vm.moveSelection('down');
        pending.resolve(saved());
        await flushPromises();
        expect(wrapper.emitted('knowledgeReference')).toBeUndefined();
    });

    it('user changes the surrounding draft while a citation is validated and receives no late insertion', async () => {
        const pending = deferred<KnowledgeReadResult | null>();
        let validating = false;
        const wrapper = await openKnowledge(async (id) =>
            validating ? pending.promise : saved(id)
        );
        validating = true;
        await press(editor, 'Tab');
        editor.value = 'Changed context @saved after';
        pending.resolve(saved());
        await flushPromises();
        expect(wrapper.emitted('knowledgeReference')).toBeUndefined();
        expect(editor.value).toBe('Changed context @saved after');
    });

    it('user retries a failed local read and can read the reply after storage recovers', async () => {
        let failing = true;
        const wrapper = await openKnowledge(async () => {
            if (failing) throw new Error('storage unavailable');
            return saved();
        });
        expect(wrapper.get('[role="alert"]').text()).toContain('Could not read');
        failing = false;
        await wrapper.get('[data-testid="knowledge-reader-retry"]').trigger('click');
        await flushPromises();
        expect(wrapper.text()).toContain('first original passage');
        expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    });

    it('user attempts to reference an updated reply and sees the new version without inserting stale text', async () => {
        let current = saved();
        const wrapper = await openKnowledge(async () => current);
        await wrapper.vm.openHighlightedItem();
        await flushPromises();
        current = { ...current, body: 'Revised passage', contentHash: 'revised' };
        await press(wrapper.get('[data-testid="knowledge-reader"]').element, 'Tab');
        expect(wrapper.emitted('knowledgeReference')).toBeUndefined();
        expect(wrapper.get('[role="alert"]').text()).toContain('updated');
        expect(wrapper.text()).not.toContain('first original passage');
        expect(wrapper.text()).toContain('Revised passage');
    });

    it('user attempts to open a removed reply and gets unavailable feedback without opening its old source', async () => {
        let available = true;
        const wrapper = await openKnowledge(async () => (available ? saved() : null));
        await wrapper.vm.openHighlightedItem();
        await flushPromises();
        available = false;
        await press(wrapper.get('[data-testid="knowledge-reader"]').element, 'Enter');
        expect(getTauriInvokeCalls('plugin:opener|open_url')).toHaveLength(0);
        expect(wrapper.text()).not.toContain('first original passage');
        expect(wrapper.get('[role="alert"]').text()).toContain('no longer available');
    });
});
