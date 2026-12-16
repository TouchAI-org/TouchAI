import { closeTestDatabases } from '@tests/database/sqliteHarness';
import { mountComposable } from '@tests/utils/composables';
import { createTestSearchHost } from '@tests/utils/searchHost';
import { createSettingsWindowFixture } from '@tests/utils/settingsWindow';
import { getTauriInvokeCalls, mockTauriCommand } from '@tests/utils/tauri';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, nextTick, ref } from 'vue';

import { type KnowledgeReadResult, searchApiKey } from '@/app/api/search/queries';
import { settingsApiKey } from '@/app/api/settings/preferences';
import { setLocale } from '@/i18n';
import QuickSearchPanel from '@/views/SearchView/components/QuickSearchPanel/index.vue';
import KnowledgeNoteDialog from '@/views/SearchView/components/QuickSearchPanel/KnowledgeNoteDialog.vue';
import {
    useSearchKeyboard,
    useSearchPageController,
} from '@/views/SearchView/composables/useSearchPage';
import type { QuickSearchHandle } from '@/views/SearchView/types';

const confirmMock = vi.hoisted(() => vi.fn());

// The confirm dialog owns its coverage; here only the answer drives the flow.
vi.mock('@composables/useConfirm', () => ({ useConfirm: () => ({ confirm: confirmMock }) }));

// Only the menu surface is replaced, so a case can record the real open it was handed.
const contextMenuOpen = vi.hoisted(() => vi.fn());

vi.mock('@composables/useContextMenu', () => ({
    useContextMenu: () => ({ open: contextMenuOpen, close: vi.fn() }),
}));

// The reply dialogs teleport into the settings shell, so they have to leave before that
// fixture does; an automatic unmount after teardown detaches the teleport anchor instead.
const live = new Set<{ unmount: () => void }>();

function track<T extends { unmount: () => void }>(wrapper: T): T {
    live.add(wrapper);
    return wrapper;
}

function release(wrapper: { unmount: () => void }) {
    live.delete(wrapper);
    wrapper.unmount();
}

type Panel = Awaited<ReturnType<typeof openKnowledge>>;

let preferences: ReturnType<typeof createSettingsWindowFixture>;
let card: HTMLDivElement;
let editor: HTMLInputElement;
let notifyResize: () => void;
const keyboardCleanups: (() => void)[] = [];

/** Stands in for the saved replies the real service stores, written by the same CAS rules. */
let store: Map<string, KnowledgeReadResult>;
let readCalls: string[];
let writeCalls: [string, string | null, string | null][];
let removeCalls: string[];
let writeGate: ReturnType<typeof deferredVoid> | null;
let readGate: ReturnType<typeof deferredVoid> | null;
let searchGate: ReturnType<typeof deferredVoid> | null;
let removeGate: ReturnType<typeof deferredVoid> | null;
// The fixture releases the global as soon as it takes a gate, so a case proves it reached
// the wait through this list instead of through the handle it can no longer read.
let searchParked: ReturnType<typeof deferredVoid>[];
let readParked: ReturnType<typeof deferredVoid>[];
let removeParked: ReturnType<typeof deferredVoid>[];
let searchAttempts: number;
let writeThrows = false;
let readThrows = false;
let removeThrows = false;

function reply(id: string, note: string | null): KnowledgeReadResult {
    return {
        id,
        title: `${id} saved reply`,
        openUrl: `https://linux.do/t/topic/123/${id === 'first' ? 1 : 2}`,
        siteInstance: 'linux.do',
        author: 'Original author',
        body: `${id} original passage`,
        note,
        contentHash: `hash-${id}`,
        coverage: 'excerpt',
        selectorKind: 'post',
        selectorValue: id,
        savedAt: '2026-12-01T00:00:00.000Z',
    };
}

function deferredVoid() {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => (resolve = done));
    return { promise, resolve };
}

/** Holds a discard prompt unanswered while the case lets something else land first. */
function deferredBoolean() {
    let resolve!: (value: boolean) => void;
    const promise = new Promise<boolean>((done) => (resolve = done));
    return { promise, resolve };
}

/** Arms the knowledge provider for the next search and keeps the handle for the case. */
function armSearchRefresh() {
    const refresh = deferredVoid();
    searchGate = refresh;
    return refresh;
}

/** The provider took the gate and is parked inside the search, so the refresh is really open. */
async function expectParkedIn(parked: ReturnType<typeof deferredVoid>[], gate: unknown) {
    await settle();
    expect(parked, 'the call never waited on this gate').toContain(gate);
}

function matched(query: string) {
    return [...store.values()].filter((item) =>
        [item.title, item.body, item.note].some((text) => text?.includes(query))
    );
}

function createHost() {
    return createTestSearchHost({
        loadReferenceSuggestions: async () => [],
        knowledge: {
            async search(query) {
                searchAttempts += 1;
                const gate = searchAttempts === 1 ? null : searchGate;
                searchGate = null;
                if (gate) {
                    searchParked.push(gate);
                    await gate.promise;
                }
                return matched(query);
            },
        },
        readKnowledge: async (id) => {
            readCalls.push(id);
            const gate = readGate;
            readGate = null;
            if (gate) {
                readParked.push(gate);
                await gate.promise;
            }
            if (readThrows) throw new Error('database is busy');
            return store.get(id) ?? null;
        },
        updateKnowledgeNote: async (id, note, expectedNote) => {
            writeCalls.push([id, note, expectedNote]);
            if (writeGate) await writeGate.promise;
            if (writeThrows) throw new Error('database is busy');
            const current = store.get(id);
            if (!current) return { status: 'unavailable' };
            if (current.note !== expectedNote) return { status: 'conflict', item: current };
            const next = { ...current, note };
            store.set(id, next);
            return { status: 'updated', item: next };
        },
        removeKnowledge: async (id) => {
            removeCalls.push(id);
            const gate = removeGate;
            removeGate = null;
            if (gate) {
                removeParked.push(gate);
                await gate.promise;
            }
            if (removeThrows) throw new Error('database is busy');
            if (!store.has(id)) return false;
            store.delete(id);
            return true;
        },
    });
}

async function settle() {
    for (let round = 0; round < 4; round += 1) {
        await flushPromises();
        await nextTick();
    }
}

/** A query change goes through the panel's debounce, so real time has to pass for it. */
async function waitDebounced() {
    await new Promise((resolve) => setTimeout(resolve, 120));
    await settle();
}

async function openKnowledge(
    options: { query?: string; referenceMode?: boolean; compact?: boolean } = {}
) {
    const host = createHost();
    const wrapper = track(
        mount(QuickSearchPanel, {
            props: {
                open: true,
                searchQuery: options.query ?? 'saved',
                compact: options.compact ?? false,
                referenceMode: options.referenceMode ?? false,
            },
            global: {
                plugins: [createPinia()],
                provide: {
                    [searchApiKey as symbol]: host.api,
                    [settingsApiKey as symbol]: preferences.window.api,
                },
            },
            attachTo: card,
        })
    );
    wrapper.vm.open();
    await settle();
    notifyResize();
    if (!wrapper.vm.getHighlightedItem()) wrapper.vm.moveSelection('down');
    await settle();
    return wrapper;
}

async function press(target: Element, key: string, init: KeyboardEventInit = {}) {
    const event = new KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
        ...init,
    });
    target.dispatchEvent(event);
    await settle();
    return event;
}

async function typeNote(text: string) {
    const input = noteInput();
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
}

/** Reload is offered only after storage says the note moved under the open editor. */
async function reachConflict(draft: string) {
    await typeNote(draft);
    store.set('first', reply('first', 'Written from another window'));
    noteButton('knowledge-note-save').click();
    await settle();
    expect(statusBlock()?.dataset.status).toBe('conflict');
}

/**
 * Agrees to the reload, parks its read, then leaves a close prompt unanswered, so a case can
 * let the reload answer land inside a discard the user has already started to answer.
 */
async function openClosePromptOverAParkedReload(wrapper: Panel) {
    await openNoteEditor(wrapper);
    await reachConflict('Draft held across a reload');
    const reloadDiscard = deferredBoolean();
    confirmMock.mockImplementationOnce(() => reloadDiscard.promise);
    noteButton('knowledge-note-reload').click();
    await settle();
    const gate = deferredVoid();
    readGate = gate;
    reloadDiscard.resolve(true);
    await expectParkedIn(readParked, gate);
    const closeDiscard = deferredBoolean();
    confirmMock.mockImplementationOnce(() => closeDiscard.promise);
    noteButton('knowledge-note-cancel').click();
    await settle();
    expect(confirmMock, 'the close over a dirty draft never asked').toHaveBeenCalledTimes(2);
    return { gate, closeDiscard };
}

function dialog(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[data-knowledge-note-dialog]');
}

function inDialog<T extends Element>(testid: string): T {
    const found = dialog()?.querySelector<T>(`[data-testid="${testid}"]`);
    expect(found, `${testid} is missing from the note editor`).not.toBeNull();
    return found!;
}

function noteInput(): HTMLTextAreaElement {
    return inDialog<HTMLTextAreaElement>('knowledge-note-input');
}

function noteButton(testid: string): HTMLButtonElement {
    return inDialog<HTMLButtonElement>(testid);
}

function statusBlock(): HTMLElement | null {
    return dialog()?.querySelector<HTMLElement>('[data-testid="knowledge-note-status"]') ?? null;
}

async function openNoteEditor(wrapper: Panel): Promise<HTMLElement> {
    const entry = wrapper.get('[data-testid="knowledge-note-edit"]').element as HTMLButtonElement;
    // A real pointer click puts the focus on the entry, which is where the editor gives it back.
    entry.focus();
    entry.click();
    await settle();
    const opened = dialog();
    expect(opened, 'the note editor did not open').not.toBeNull();
    return opened!;
}

function rowLabels(wrapper: Panel) {
    return wrapper.findAll('[data-slot="result-item"]').map((row) => row.text());
}

function highlightedId(wrapper: Panel) {
    const match = wrapper.vm.getHighlightedItem() as { result: { id: string } } | null;
    return match?.result.id ?? null;
}

function highlightedLabel(wrapper: Panel) {
    return wrapper.vm.getHighlightedItem()?.result.label ?? null;
}

/** Two saved documents ahead of the replies, so a file row is a real choice to make. */
function showFileRows() {
    mockTauriCommand('quick_search_search_shortcuts', {
        shortcuts: [],
        files: [
            { name: 'Alpha.md', path: 'D:\\docs\\Alpha.md', source: 'file' },
            { name: 'Beta.md', path: 'D:\\docs\\Beta.md', source: 'file' },
        ],
        total_files: 2,
        total_results: 2,
        next_offset: 2,
    });
}

/** The pointer on a row, which is what a user actually does when they mean that row. */
async function rightClickRow(wrapper: Panel, label: string) {
    const rows = wrapper.findAll('[data-slot="result-item"]');
    const index = rows.findIndex(
        (row) => row.get('[data-slot="result-item-label"]').text() === label
    );
    expect(index, `no row labelled ${label}`).toBeGreaterThanOrEqual(0);
    await rows[index]!.trigger('contextmenu');
    await settle();
    return index;
}

async function moveHighlight(wrapper: Panel, times = 1) {
    for (let step = 0; step < times; step += 1) wrapper.vm.moveSelection('down');
    await settle();
}

/** A file row may sort first, so the reply is chosen by id instead of by one step. */
async function selectKnowledgeRow(wrapper: Panel, id: string) {
    // The pointer does not wrap around the end of the list, so a later row needs the other way.
    for (const direction of ['down', 'up'] as const) {
        for (let step = 0; step < 8 && highlightedId(wrapper) !== id; step += 1) {
            wrapper.vm.moveSelection(direction);
            await settle();
        }
        if (highlightedId(wrapper) === id) break;
    }
    expect(
        highlightedId(wrapper),
        `no reply named ${id} among [${rowLabels(wrapper).join(' / ')}]`
    ).toBe(id);
}

function readerMode(wrapper: Panel) {
    return wrapper.get<HTMLElement>('[data-testid="knowledge-reader"]').element.dataset.mode;
}

async function expandReader(wrapper: Panel) {
    wrapper.get<HTMLButtonElement>('[data-testid="knowledge-reader-expand"]').element.click();
    await settle();
    expect(readerMode(wrapper)).toBe('full');
}

async function collapseReader(wrapper: Panel) {
    await press(wrapper.get('[data-testid="knowledge-reader"]').element, 'Escape');
    expect(readerMode(wrapper)).toBe('split');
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

beforeEach(async () => {
    // Any node still in the body belongs to a finished case. Clearing it here, rather than in
    // afterEach, keeps the DOM alive while the auto-unmount is detaching the last wrapper.
    document.body.innerHTML = '';
    preferences = createSettingsWindowFixture();
    await preferences.initialize();
    setLocale('en-US');
    vi.clearAllMocks();
    confirmMock.mockResolvedValue(true);
    readCalls = [];
    writeCalls = [];
    removeCalls = [];
    writeGate = null;
    readGate = null;
    searchGate = null;
    removeGate = null;
    searchParked = [];
    readParked = [];
    removeParked = [];
    searchAttempts = 0;
    writeThrows = false;
    readThrows = false;
    removeThrows = false;
    store = new Map([
        ['first', reply('first', 'My independent note')],
        ['second', reply('second', null)],
    ]);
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
    Object.defineProperty(card, 'clientWidth', { get: () => 750 });
    Object.defineProperty(card, 'offsetWidth', { get: () => 750 });
    card.getBoundingClientRect = () => new DOMRect(0, 0, 750, 384);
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
    // The wrappers leave before the fixture that hosts their teleported dialogs, or the
    // dialog anchor is already detached when Vue comes to remove it.
    const mounted = [...live];
    live.clear();
    mounted.forEach((wrapper) => wrapper.unmount());
    keyboardCleanups.splice(0).forEach((cleanup) => cleanup());
    preferences.dispose();
    closeTestDatabases();
    vi.unstubAllGlobals();
});

describe('given the reader shows a saved reply', () => {
    it('user finds note editing and deletion as quiet actions under the reply', async () => {
        const wrapper = await openKnowledge();
        const edit = wrapper.get('[data-testid="knowledge-note-edit"]');
        const remove = wrapper.get('[data-testid="knowledge-delete"]');
        expect(edit.text()).toBeTruthy();
        expect(remove.text()).toBeTruthy();
        expect(wrapper.find('[data-knowledge-note-dialog]').exists()).toBe(false);
    });

    it('user opens the editor beside the list and reads back the note they saved', async () => {
        const wrapper = await openKnowledge();
        const opened = await openNoteEditor(wrapper);
        expect(noteInput().value).toBe('My independent note');
        expect(opened.closest('[data-search-knowledge-reader]')).toBeNull();
        expect(document.activeElement).toBe(noteInput());
        expect(readCalls.filter((id) => id === 'first')).toHaveLength(1);
        expect(wrapper.get('[data-testid="knowledge-reader"]').text()).toContain(
            'My independent note'
        );
    });

    it('user saves the spaces and line breaks they typed around the note', async () => {
        const padded = '  先看结论\n换行也要留着  ';
        const wrapper = await openKnowledge();
        await openNoteEditor(wrapper);
        await typeNote(padded);
        noteButton('knowledge-note-save').click();
        await settle();
        expect(writeCalls).toEqual([['first', padded, 'My independent note']]);
        expect(dialog()).toBeNull();
        expect(wrapper.get('[data-testid="knowledge-reader-note"]').text()).toContain('先看结论');
        const readerText = wrapper.get('[data-testid="knowledge-reader"]').text();
        expect(readerText).toContain('first saved reply');
    });

    it('user hands the blank they left to the service instead of deciding for it', async () => {
        const wrapper = await openKnowledge();
        await openNoteEditor(wrapper);
        await typeNote('');
        noteButton('knowledge-note-save').click();
        await settle();
        expect(writeCalls).toEqual([['first', '', 'My independent note']]);
        expect(store.get('first')?.note).toBe('');
    });

    it('user keeps the reply they were editing after the search behind it changes', async () => {
        const wrapper = await openKnowledge();
        await openNoteEditor(wrapper);
        await typeNote('Draft that must survive');
        await wrapper.setProps({ searchQuery: 'nothing matches this' });
        await waitDebounced();
        expect(noteInput()?.value).toBe('Draft that must survive');
        expect(dialog()?.dataset.knowledgeNoteDialog).toBe('first');
        noteButton('knowledge-note-save').click();
        await settle();
        expect(writeCalls.map(([id]) => id)).toEqual(['first']);
    });
});

describe('given the note changed somewhere else', () => {
    it('user keeps the text they typed and cannot overwrite with the stale version', async () => {
        const wrapper = await openKnowledge();
        await openNoteEditor(wrapper);
        await typeNote('What I meant to save');
        store.set('first', reply('first', 'Someone else wrote this'));
        noteButton('knowledge-note-save').click();
        await settle();
        expect(statusBlock()?.dataset.status).toBe('conflict');
        expect(noteInput().value).toBe('What I meant to save');
        noteButton('knowledge-note-save').click();
        await settle();
        expect(writeCalls).toHaveLength(1);
        expect(store.get('first')?.note).toBe('Someone else wrote this');
    });

    it('user reloads the note only after agreeing to lose the draft they typed', async () => {
        const wrapper = await openKnowledge();
        await openNoteEditor(wrapper);
        await typeNote('What I meant to save');
        store.set('first', reply('first', 'Someone else wrote this'));
        noteButton('knowledge-note-save').click();
        await settle();
        expect(statusBlock()?.dataset.status).toBe('conflict');
        confirmMock.mockResolvedValueOnce(false);
        noteButton('knowledge-note-reload').click();
        await settle();
        expect(confirmMock).toHaveBeenCalledTimes(1);
        expect(noteInput().value).toBe('What I meant to save');
        noteButton('knowledge-note-reload').click();
        await settle();
        expect(noteInput().value).toBe('Someone else wrote this');
        expect(dialog()?.dataset.knowledgeNoteDialog).toBe('first');
        noteButton('knowledge-note-save').click();
        await settle();
        expect(writeCalls[1]).toEqual([
            'first',
            'Someone else wrote this',
            'Someone else wrote this',
        ]);
        expect(dialog()).toBeNull();
    });

    it('user reloads again when storage refuses the read and the draft is kept', async () => {
        const wrapper = await openKnowledge();
        await openNoteEditor(wrapper);
        await typeNote('Draft that must survive a failed reload');
        store.set('first', reply('first', 'Someone else wrote this'));
        noteButton('knowledge-note-save').click();
        await settle();
        readThrows = true;
        noteButton('knowledge-note-reload').click();
        await settle();
        expect(statusBlock()?.dataset.status).toBe('read-failed');
        expect(noteInput().value).toBe('Draft that must survive a failed reload');
        expect(noteInput().disabled).toBe(false);
        expect(noteButton('knowledge-note-save').disabled).toBe(true);
        readThrows = false;
        noteButton('knowledge-note-reload').click();
        await settle();
        expect(noteInput().value).toBe('Someone else wrote this');
        expect(noteButton('knowledge-note-save').disabled).toBe(false);
        noteButton('knowledge-note-save').click();
        await settle();
        expect(writeCalls.at(-1)).toEqual([
            'first',
            'Someone else wrote this',
            'Someone else wrote this',
        ]);
    });

    it('user reloads a reply that storage no longer has and can copy the draft out', async () => {
        const wrapper = await openKnowledge();
        await openNoteEditor(wrapper);
        await typeNote('Draft for a reply that vanished');
        store.set('first', reply('first', 'Someone else wrote this'));
        noteButton('knowledge-note-save').click();
        await settle();
        store.delete('first');
        noteButton('knowledge-note-reload').click();
        await settle();
        expect(statusBlock()?.dataset.status).toBe('unavailable');
        expect(noteInput().value).toBe('Draft for a reply that vanished');
        expect(dialog()).not.toBeNull();
        expect(noteButton('knowledge-note-save').disabled).toBe(true);
    });

    it('user leaves the panel while a reload is running and the answer lands nowhere', async () => {
        const wrapper = await openKnowledge();
        await openNoteEditor(wrapper);
        await typeNote('Draft with a reload in flight');
        store.set('first', reply('first', 'Someone else wrote this'));
        noteButton('knowledge-note-save').click();
        await settle();
        const gate = deferredVoid();
        readGate = gate;
        noteButton('knowledge-note-reload').click();
        await settle();
        release(wrapper);
        gate.resolve();
        await settle();
        expect(dialog()).toBeNull();
        expect(store.get('first')?.note).toBe('Someone else wrote this');
    });

    it('user closes the editor while a reload read is running and the answer cannot reopen it', async () => {
        const wrapper = await openKnowledge();
        await openNoteEditor(wrapper);
        await reachConflict('Draft with a read still owed');
        const gate = deferredVoid();
        readGate = gate;
        noteButton('knowledge-note-reload').click();
        await settle();
        noteButton('knowledge-note-cancel').click();
        await settle();
        expect(dialog()).toBeNull();
        gate.resolve();
        await settle();
        expect(dialog()).toBeNull();
        expect(wrapper.get('[data-testid="knowledge-reader-note"]').text()).toContain(
            'My independent note'
        );
    });

    it('user confirms the close while a reload read is owed and the late answer cannot take it back', async () => {
        const wrapper = await openKnowledge();
        const entry = wrapper.get('[data-testid="knowledge-note-edit"]').element;
        const { gate, closeDiscard } = await openClosePromptOverAParkedReload(wrapper);
        const readsBefore = readCalls.length;
        gate.resolve();
        await settle();
        closeDiscard.resolve(true);
        await settle();
        expect(dialog(), 'the reload receipt swallowed the confirmed close').toBeNull();
        expect(readCalls, 'restaging an open editor asked storage again').toHaveLength(readsBefore);
        expect(document.activeElement).toBe(entry);
        expect(wrapper.get('[data-testid="knowledge-reader-note"]').text()).toContain(
            'Written from another window'
        );
    });

    it('user keeps editing after a reload landed during the prompt and saves on that new base', async () => {
        const wrapper = await openKnowledge();
        await openNoteEditor(wrapper);
        await reachConflict('Draft held across a reload');
        const reloadDiscard = deferredBoolean();
        confirmMock.mockImplementationOnce(() => reloadDiscard.promise);
        noteButton('knowledge-note-reload').click();
        await settle();
        const gate = deferredVoid();
        readGate = gate;
        reloadDiscard.resolve(true);
        await expectParkedIn(readParked, gate);
        const closeDiscard = deferredBoolean();
        confirmMock.mockImplementationOnce(() => closeDiscard.promise);
        noteButton('knowledge-note-cancel').click();
        await settle();
        gate.resolve();
        await settle();
        closeDiscard.resolve(false);
        await settle();
        expect(dialog()).not.toBeNull();
        expect(noteInput().value).toBe('Written from another window');
        expect(noteInput().disabled).toBe(false);
        expect(statusBlock()).toBeNull();
        expect(noteButton('knowledge-note-save').disabled).toBe(false);
        await typeNote('Edited on the reloaded base');
        noteButton('knowledge-note-save').click();
        await settle();
        expect(writeCalls.at(-1)).toEqual([
            'first',
            'Edited on the reloaded base',
            'Written from another window',
        ]);
        expect(dialog()).toBeNull();
    });

    it('user clicks cancel again while a reload answer is landing and no extra prompt is spent', async () => {
        const wrapper = await openKnowledge();
        const { gate, closeDiscard } = await openClosePromptOverAParkedReload(wrapper);
        gate.resolve();
        await settle();
        await typeNote('Retyped after the reload landed');
        noteButton('knowledge-note-cancel').click();
        await settle();
        expect(
            confirmMock,
            'the reload answer unlocked the prompt that was still unanswered'
        ).toHaveBeenCalledTimes(2);
        closeDiscard.resolve(true);
        await settle();
        expect(dialog()).toBeNull();
        expect(store.get('first')?.note).toBe('Written from another window');
    });

    it('user reopens the same reply and a read that was still running cannot overwrite it', async () => {
        const wrapper = await openKnowledge();
        await openNoteEditor(wrapper);
        await reachConflict('Draft kept across the reload');
        const gate = deferredVoid();
        readGate = gate;
        noteButton('knowledge-note-reload').click();
        await expectParkedIn(readParked, gate);
        noteButton('knowledge-note-cancel').click();
        await settle();
        await openNoteEditor(wrapper);
        expect(noteInput().value).toBe('My independent note');
        gate.resolve();
        await settle();
        expect(noteInput().value).toBe('My independent note');
        expect(statusBlock()).toBeNull();
        expect(dialog()?.dataset.knowledgeNoteDialog).toBe('first');
    });

    it('user reopens the same reply and a read that later fails shows no error in it', async () => {
        const wrapper = await openKnowledge();
        await openNoteEditor(wrapper);
        await reachConflict('Draft before a read that will fail');
        const gate = deferredVoid();
        readGate = gate;
        noteButton('knowledge-note-reload').click();
        await expectParkedIn(readParked, gate);
        noteButton('knowledge-note-cancel').click();
        await settle();
        readThrows = true;
        await openNoteEditor(wrapper);
        await settle();
        // The reopened editor is open while the abandoned read settles.
        expect(noteInput().value).toBe('My independent note');
        gate.resolve();
        await settle();
        expect(statusBlock()).toBeNull();
        expect(noteInput().value).toBe('My independent note');
        expect(noteButton('knowledge-note-save').disabled).toBe(false);
    });

    it('user reopens the same reply and a read that finds it gone keeps the editor usable', async () => {
        const wrapper = await openKnowledge();
        await openNoteEditor(wrapper);
        await reachConflict('Draft before a read that finds nothing');
        const gate = deferredVoid();
        readGate = gate;
        noteButton('knowledge-note-reload').click();
        await expectParkedIn(readParked, gate);
        noteButton('knowledge-note-cancel').click();
        await settle();
        store.delete('first');
        await openNoteEditor(wrapper);
        await settle();
        // The reopened editor is open while the abandoned read finds the reply gone.
        expect(noteInput().value).toBe('My independent note');
        gate.resolve();
        await settle();
        expect(statusBlock()).toBeNull();
        expect(noteInput().value).toBe('My independent note');
        expect(noteButton('knowledge-note-save').disabled).toBe(false);
    });

    it('user is told the reply is gone and the draft they typed is still there', async () => {
        const wrapper = await openKnowledge();
        await openNoteEditor(wrapper);
        await typeNote('Work I have not saved anywhere');
        store.delete('first');
        noteButton('knowledge-note-save').click();
        await settle();
        expect(statusBlock()?.dataset.status).toBe('unavailable');
        expect(noteInput().value).toBe('Work I have not saved anywhere');
        expect(dialog()).not.toBeNull();
        expect(rowLabels(wrapper).join('|')).not.toContain('first saved reply');
    });

    it('user retries the note after storage refuses and the text survives', async () => {
        const wrapper = await openKnowledge();
        await openNoteEditor(wrapper);
        writeThrows = true;
        await typeNote('Kept through the failure');
        noteButton('knowledge-note-save').click();
        await settle();
        expect(statusBlock()?.dataset.status).toBe('failed');
        writeThrows = false;
        noteButton('knowledge-note-save').click();
        await settle();
        expect(writeCalls).toHaveLength(2);
        expect(writeCalls[1]).toEqual(['first', 'Kept through the failure', 'My independent note']);
        expect(dialog()).toBeNull();
    });

    it('user clicks save twice and the note is written once', async () => {
        const wrapper = await openKnowledge();
        await openNoteEditor(wrapper);
        writeGate = deferredVoid();
        await typeNote('Written once');
        noteButton('knowledge-note-save').click();
        await settle();
        noteButton('knowledge-note-save').click();
        noteButton('knowledge-note-cancel').click();
        await settle();
        expect(confirmMock).not.toHaveBeenCalled();
        expect(dialog()).not.toBeNull();
        writeGate.resolve();
        await settle();
        expect(writeCalls).toHaveLength(1);
        expect(dialog()).toBeNull();
    });

    it('user finishes a slow write after the reader moved and the list follows', async () => {
        const wrapper = await openKnowledge();
        await openNoteEditor(wrapper);
        writeGate = deferredVoid();
        await typeNote('Saved while the reader moved');
        noteButton('knowledge-note-save').click();
        await settle();
        await moveHighlight(wrapper);
        expect(wrapper.get('[data-testid="knowledge-reader"]').text()).toContain('second');
        writeGate.resolve();
        await settle();
        expect(dialog()).toBeNull();
        expect(wrapper.get('[data-testid="knowledge-reader"]').text()).toContain(
            'second original passage'
        );
        expect(wrapper.text()).not.toContain('Saved while the reader moved');
        expect(store.get('first')?.note).toBe('Saved while the reader moved');
    });
});

describe('given the note editor is open while the window router is listening', () => {
    it('user closes an untouched note without being asked and gets the entry back', async () => {
        const wrapper = await openKnowledge();
        const { sent } = await installWindowKeyboard(wrapper.vm as unknown as QuickSearchHandle);
        const entry = wrapper.get('[data-testid="knowledge-note-edit"]').element;
        await openNoteEditor(wrapper);
        noteButton('knowledge-note-cancel').click();
        await settle();
        expect(confirmMock).not.toHaveBeenCalled();
        expect(dialog()).toBeNull();
        expect(entry.isConnected, 'the entry the editor was opened from is gone').toBe(true);
        expect(document.activeElement).toBe(entry);
        expect(editor.value).toBe('before @saved after');
        expect(sent).toEqual([]);
    });

    it('user leaves a changed note only after agreeing to discard it', async () => {
        const wrapper = await openKnowledge();
        const { sent } = await installWindowKeyboard(wrapper.vm as unknown as QuickSearchHandle);
        await openNoteEditor(wrapper);
        await typeNote('Typed and unsaved');
        confirmMock.mockResolvedValueOnce(false);
        noteButton('knowledge-note-cancel').click();
        await settle();
        expect(confirmMock).toHaveBeenCalledTimes(1);
        expect(dialog()).not.toBeNull();
        expect(noteInput().value).toBe('Typed and unsaved');
        noteButton('knowledge-note-cancel').click();
        await settle();
        expect(dialog()).toBeNull();
        expect(sent).toEqual([]);
        expect(editor.value).toBe('before @saved after');
    });

    it('user presses Enter in the note and the draft is neither sent nor opened', async () => {
        const wrapper = await openKnowledge();
        const { sent } = await installWindowKeyboard(wrapper.vm as unknown as QuickSearchHandle);
        await openNoteEditor(wrapper);
        await press(noteInput(), 'Enter');
        expect(sent).toEqual([]);
        expect(getTauriInvokeCalls('plugin:opener|open_url')).toHaveLength(0);
        expect(writeCalls).toEqual([]);
        expect(dialog()).not.toBeNull();
    });

    it('user presses Tab in the note and no citation lands in the draft', async () => {
        const wrapper = await openKnowledge();
        const { sent } = await installWindowKeyboard(wrapper.vm as unknown as QuickSearchHandle);
        await openNoteEditor(wrapper);
        await press(noteInput(), 'Tab');
        expect(wrapper.emitted('knowledgeReference')).toBeUndefined();
        expect(sent).toEqual([]);
        expect(dialog()).not.toBeNull();
    });

    it('user presses Escape in the note and only the dialog answers', async () => {
        const wrapper = await openKnowledge();
        const { sent } = await installWindowKeyboard(wrapper.vm as unknown as QuickSearchHandle);
        await openNoteEditor(wrapper);
        await typeNote('Escape must ask first');
        confirmMock.mockResolvedValueOnce(false);
        await press(noteInput(), 'Escape');
        expect(confirmMock).toHaveBeenCalledTimes(1);
        expect(dialog()).not.toBeNull();
        expect(noteInput().value).toBe('Escape must ask first');
        expect(highlightedId(wrapper)).toBe('first');
        expect(wrapper.find('[data-testid="knowledge-reader"]').exists()).toBe(true);
        expect(editor.value).toBe('before @saved after');
        expect(sent).toEqual([]);
    });

    it.each([{ init: { isComposing: true } }, { init: { keyCode: 229 } }])(
        'user is mid input method and nothing leaves the note',
        async ({ init }) => {
            const wrapper = await openKnowledge();
            const { sent } = await installWindowKeyboard(
                wrapper.vm as unknown as QuickSearchHandle
            );
            await openNoteEditor(wrapper);
            for (const key of ['Enter', 'Tab', 'Escape']) {
                await press(noteInput(), key, init);
            }
            expect(confirmMock).not.toHaveBeenCalled();
            expect(writeCalls).toEqual([]);
            expect(wrapper.emitted('knowledgeReference')).toBeUndefined();
            expect(sent).toEqual([]);
            expect(dialog()).not.toBeNull();
        }
    );
});

describe('given the editor is mounted on its own while an answer is pending', () => {
    function mountDialog(target: { itemId: string; note: string; expectedNote: string | null }) {
        const host = createHost();
        return track(
            mount(KnowledgeNoteDialog, {
                props: { open: true, target },
                global: { provide: { [searchApiKey as symbol]: host.api } },
                attachTo: document.body,
            })
        );
    }

    it('user reopens the editor and the late discard answer closes nothing', async () => {
        const wrapper = mountDialog({ itemId: 'first', note: 'Stored', expectedNote: 'Stored' });
        await settle();
        await typeNote('Typed but unsaved');
        let answer!: (value: boolean) => void;
        confirmMock.mockImplementationOnce(
            () => new Promise<boolean>((resolve) => (answer = resolve))
        );
        noteButton('knowledge-note-cancel').click();
        await settle();
        await wrapper.setProps({
            target: { itemId: 'first', note: 'Fresh snapshot', expectedNote: 'Stored' },
        });
        await settle();
        answer(true);
        await settle();
        expect(wrapper.emitted('dismiss')).toBeUndefined();
        expect(noteInput().value).toBe('Fresh snapshot');
    });

    it('user clicks cancel twice while the prompt is up and only one prompt is asked', async () => {
        const wrapper = mountDialog({ itemId: 'first', note: 'Stored', expectedNote: 'Stored' });
        await settle();
        await typeNote('Typed twice over');
        let answer!: (value: boolean) => void;
        confirmMock.mockImplementationOnce(
            () => new Promise<boolean>((resolve) => (answer = resolve))
        );
        const cancel = noteButton('knowledge-note-cancel');
        cancel.click();
        await settle();
        cancel.click();
        await settle();
        expect(confirmMock).toHaveBeenCalledTimes(1);
        answer(true);
        await settle();
        expect(wrapper.emitted('dismiss')).toHaveLength(1);
    });

    it('user reopens the same reply and the write that was running cannot save over it', async () => {
        // The store starts on the CAS token, so this write really completes once released.
        store.set('first', reply('first', 'Stored'));
        const wrapper = mountDialog({ itemId: 'first', note: 'Stored', expectedNote: 'Stored' });
        await settle();
        const gate = deferredVoid();
        writeGate = gate;
        await typeNote('First attempt');
        noteButton('knowledge-note-save').click();
        await settle();
        expect(writeCalls).toEqual([['first', 'First attempt', 'Stored']]);
        await wrapper.setProps({ open: false });
        await settle();
        await wrapper.setProps({
            open: true,
            target: { itemId: 'first', note: 'Second attempt', expectedNote: 'Stored' },
        });
        await settle();
        gate.resolve();
        await settle();
        // Closing the editor is not a rollback: the write it sent is already stored.
        expect(wrapper.emitted('saved')).toBeUndefined();
        expect(store.get('first')?.note).toBe('First attempt');
        expect(noteInput().value).toBe('Second attempt');
        expect(statusBlock()).toBeNull();
    });

    it('user reopens the editor before a rejected write answers and the new draft stays clean', async () => {
        store.set('first', reply('first', 'Stored'));
        const wrapper = mountDialog({ itemId: 'first', note: 'Stored', expectedNote: 'Stored' });
        await settle();
        const gate = deferredVoid();
        writeGate = gate;
        await typeNote('Doomed attempt');
        noteButton('knowledge-note-save').click();
        await settle();
        expect(writeCalls).toEqual([['first', 'Doomed attempt', 'Stored']]);
        await wrapper.setProps({ open: false });
        await settle();
        await wrapper.setProps({
            open: true,
            target: { itemId: 'first', note: 'Stored', expectedNote: 'Stored' },
        });
        await settle();
        writeThrows = true;
        gate.resolve();
        await settle();
        // The failure belongs to the closed editor, so it cannot mark this one broken.
        expect(statusBlock()).toBeNull();
        expect(noteInput().value).toBe('Stored');
        expect(noteButton('knowledge-note-save').disabled).toBe(false);
    });

    it('user only closes the editor while a write is owed and the receipt leaves the panel alone', async () => {
        store.set('first', reply('first', 'Stored'));
        const wrapper = mountDialog({ itemId: 'first', note: 'Stored', expectedNote: 'Stored' });
        await settle();
        const gate = deferredVoid();
        writeGate = gate;
        await typeNote('Saved after the editor went away');
        noteButton('knowledge-note-save').click();
        await settle();
        expect(writeCalls).toEqual([['first', 'Saved after the editor went away', 'Stored']]);
        await wrapper.setProps({ open: false });
        await settle();
        const holder = document.activeElement;
        gate.resolve();
        await settle();
        // Closing is not a rollback, and the receipt belongs to an editor nobody is looking at.
        expect(store.get('first')?.note).toBe('Saved after the editor went away');
        expect(wrapper.emitted('saved')).toBeUndefined();
        expect(document.activeElement).toBe(holder);
    });

    it('user reopens the editor and a reload answer from before cannot rewrite it', async () => {
        // This mount has no parent reload handler, so it only proves the receipt token contract.
        store.set('first', reply('first', 'Someone else wrote this'));
        const wrapper = mountDialog({ itemId: 'first', note: 'Stored', expectedNote: 'Stored' });
        await settle();
        await typeNote('Typed before the reload');
        noteButton('knowledge-note-save').click();
        await settle();
        expect(statusBlock()?.dataset.status).toBe('conflict');
        noteButton('knowledge-note-reload').click();
        await settle();
        const [reload] = wrapper.emitted('reload')!.at(-1) as [{ id: string; request: string }];
        await wrapper.setProps({
            open: true,
            target: { itemId: 'first', note: 'Typed after reopen', expectedNote: 'Stored' },
        });
        await settle();
        wrapper.vm.rearm(
            { itemId: 'first', note: 'Late answer', expectedNote: 'Stored' },
            reload.request
        );
        wrapper.vm.reloadFailed(reload.request);
        await settle();
        expect(noteInput().value).toBe('Typed after reopen');
        expect(statusBlock()).toBeNull();
    });

    it('user closes the editor during a reload and the receipt lands on nothing', async () => {
        store.set('first', reply('first', 'Someone else wrote this'));
        const wrapper = mountDialog({ itemId: 'first', note: 'Stored', expectedNote: 'Stored' });
        await settle();
        noteButton('knowledge-note-save').click();
        await settle();
        noteButton('knowledge-note-reload').click();
        await settle();
        const [reload] = wrapper.emitted('reload')!.at(-1) as [{ id: string; request: string }];
        expect(statusBlock()).toBeNull();
        await wrapper.setProps({ open: false });
        await settle();
        const holder = document.activeElement;
        wrapper.vm.rearm(
            { itemId: 'first', note: 'Late answer', expectedNote: 'Stored' },
            reload.request
        );
        wrapper.vm.reloadFailed(reload.request);
        await settle();
        expect(document.activeElement).toBe(holder);
        await wrapper.setProps({
            open: true,
            target: { itemId: 'first', note: 'Fresh draft', expectedNote: 'Stored' },
        });
        await settle();
        expect(noteInput().value).toBe('Fresh draft');
        expect(statusBlock()).toBeNull();
    });
});

describe('given the reader offers to delete a saved reply', () => {
    it('user cancels the prompt and the reply stays readable', async () => {
        const wrapper = await openKnowledge();
        confirmMock.mockResolvedValueOnce(false);
        wrapper.get('[data-testid="knowledge-delete"]').trigger('click');
        await settle();
        expect(confirmMock).toHaveBeenCalledTimes(1);
        expect(removeCalls).toEqual([]);
        expect(rowLabels(wrapper).join('|')).toContain('first saved reply');
        expect(wrapper.find('[data-testid="knowledge-reader"]').exists()).toBe(true);
    });

    it('user confirms a delete after moving on and the first reply survives', async () => {
        const wrapper = await openKnowledge();
        confirmMock.mockImplementationOnce(async () => {
            await moveHighlight(wrapper);
            return true;
        });
        wrapper.get('[data-testid="knowledge-delete"]').trigger('click');
        await settle();
        expect(removeCalls).toEqual([]);
        expect(store.has('first')).toBe(true);
    });

    it('user deletes the reply and the same query stops matching its old note', async () => {
        const wrapper = await openKnowledge({ query: 'independent' });
        wrapper.get('[data-testid="knowledge-delete"]').trigger('click');
        await settle();
        expect(removeCalls).toEqual(['first']);
        expect(store.has('first')).toBe(false);
        expect(rowLabels(wrapper)).toEqual([]);
        expect(editor.value).toBe('before @saved after');
        expect(getTauriInvokeCalls('plugin:opener|open_url')).toHaveLength(0);
    });

    it('user deletes a reply the storage no longer has and the list still refreshes', async () => {
        const wrapper = await openKnowledge({ query: 'independent' });
        store.delete('first');
        wrapper.get('[data-testid="knowledge-delete"]').trigger('click');
        await settle();
        expect(removeCalls).toEqual(['first']);
        expect(rowLabels(wrapper)).toEqual([]);
        expect(wrapper.find('[data-testid="knowledge-delete-error"]').exists()).toBe(false);
    });

    it('user keeps the reply on screen when the delete fails and retries it', async () => {
        const wrapper = await openKnowledge({ query: 'independent' });
        removeThrows = true;
        wrapper.get('[data-testid="knowledge-delete"]').trigger('click');
        await settle();
        expect(removeCalls).toEqual(['first']);
        expect(wrapper.find('[data-testid="knowledge-delete-error"]').exists()).toBe(true);
        expect(store.has('first')).toBe(true);
        expect(rowLabels(wrapper).join('|')).toContain('first saved reply');
        removeThrows = false;
        wrapper.get('[data-testid="knowledge-delete-retry"]').trigger('click');
        await settle();
        expect(wrapper.find('[data-testid="knowledge-delete-error"]').exists()).toBe(false);
        expect(store.has('first')).toBe(false);
        expect(rowLabels(wrapper)).toEqual([]);
    });

    it('user moves to another reply and the failure does not follow the retry there', async () => {
        const wrapper = await openKnowledge({ query: 'saved' });
        const errorTarget = () =>
            wrapper
                .find('[data-testid="knowledge-delete-error"]')
                .attributes('data-knowledge-delete-target');
        await selectKnowledgeRow(wrapper, 'first');
        removeThrows = true;
        wrapper.get('[data-testid="knowledge-delete"]').trigger('click');
        await settle();
        expect(removeCalls).toEqual(['first']);
        expect(errorTarget()).toBe('first');
        await selectKnowledgeRow(wrapper, 'second');
        expect(wrapper.find('[data-testid="knowledge-delete-error"]').exists()).toBe(false);
        removeThrows = false;
        wrapper.get('[data-testid="knowledge-delete"]').trigger('click');
        await settle();
        expect(removeCalls).toEqual(['first', 'second']);
        expect(store.has('second')).toBe(false);
        expect(store.has('first')).toBe(true);
        await selectKnowledgeRow(wrapper, 'first');
        expect(errorTarget()).toBe('first');
        wrapper.get('[data-testid="knowledge-delete-retry"]').trigger('click');
        await settle();
        expect(removeCalls).toEqual(['first', 'second', 'first']);
        expect(store.has('first')).toBe(false);
    });

    it('user moves to another reply before a slow failed delete answers and stays clean', async () => {
        const wrapper = await openKnowledge({ query: 'saved' });
        const errorTarget = () =>
            wrapper
                .find('[data-testid="knowledge-delete-error"]')
                .attributes('data-knowledge-delete-target');
        await selectKnowledgeRow(wrapper, 'first');
        const gate = deferredVoid();
        removeGate = gate;
        wrapper.get('[data-testid="knowledge-delete"]').trigger('click');
        await settle();
        expect(removeCalls).toEqual(['first']);
        // The delete is owed on the first reply, so the user may move on while waiting.
        await selectKnowledgeRow(wrapper, 'second');
        removeThrows = true;
        gate.resolve();
        await settle();
        expect(wrapper.find('[data-testid="knowledge-delete-error"]').exists()).toBe(false);
        expect(store.has('second')).toBe(true);
        await selectKnowledgeRow(wrapper, 'first');
        expect(errorTarget()).toBe('first');
        removeThrows = false;
        await selectKnowledgeRow(wrapper, 'second');
        wrapper.get('[data-testid="knowledge-delete"]').trigger('click');
        await settle();
        expect(removeCalls).toEqual(['first', 'second']);
        expect(store.has('second')).toBe(false);
    });

    it('user edits a reply while a delete is owed and the delete still releases its own pending', async () => {
        const wrapper = await openKnowledge({ query: 'saved' });
        await selectKnowledgeRow(wrapper, 'first');
        const gate = deferredVoid();
        removeGate = gate;
        wrapper.get('[data-testid="knowledge-delete"]').trigger('click');
        await settle();
        expect(removeCalls).toEqual(['first']);
        // The editor owns its own session, so opening and closing it cannot spend the delete.
        await openNoteEditor(wrapper);
        noteButton('knowledge-note-cancel').click();
        await settle();
        expect(dialog()).toBeNull();
        gate.resolve();
        await settle();
        expect(store.has('first')).toBe(false);
        expect(rowLabels(wrapper).join('|')).not.toContain('first saved reply');
        await selectKnowledgeRow(wrapper, 'second');
        wrapper.get('[data-testid="knowledge-delete"]').trigger('click');
        await settle();
        expect(removeCalls).toEqual(['first', 'second']);
        expect(store.has('second')).toBe(false);
    });

    it('user leaves the reply and returns before the prompt answers, so the yes is spent', async () => {
        const wrapper = await openKnowledge({ query: 'saved' });
        await selectKnowledgeRow(wrapper, 'first');
        let agree!: (value: boolean) => void;
        confirmMock.mockImplementationOnce(
            () => new Promise<boolean>((resolve) => (agree = resolve))
        );
        wrapper.get('[data-testid="knowledge-delete"]').trigger('click');
        await settle();
        await moveHighlight(wrapper);
        await selectKnowledgeRow(wrapper, 'first');
        agree(true);
        await settle();
        expect(removeCalls).toEqual([]);
        expect(store.has('first')).toBe(true);
        wrapper.get('[data-testid="knowledge-delete"]').trigger('click');
        await settle();
        expect(removeCalls).toEqual(['first']);
        expect(store.has('first')).toBe(false);
    });

    it('user leaves the panel for good while the prompt is open and a late yes deletes nothing', async () => {
        const wrapper = await openKnowledge({ query: 'saved' });
        await selectKnowledgeRow(wrapper, 'first');
        let agree!: (value: boolean) => void;
        confirmMock.mockImplementationOnce(
            () => new Promise<boolean>((resolve) => (agree = resolve))
        );
        wrapper.get('[data-testid="knowledge-delete"]').trigger('click');
        await settle();
        expect(removeCalls).toEqual([]);
        const holder = document.activeElement;
        release(wrapper);
        await settle();
        agree(true);
        await settle();
        expect(removeCalls).toEqual([]);
        expect(store.has('first')).toBe(true);
        expect(document.activeElement).toBe(holder);
    });

    // A panel can be left without being unmounted, and every way of leaving spends the yes.
    it.each([
        ['closed', { open: false }],
        ['disabled', { enabled: false }],
        ['handed over', { handoff: true }],
    ] as const)(
        'user leaves the panel %s while the delete prompt is open and a late yes deletes nothing',
        async (label, patch) => {
            const wrapper = await openKnowledge({ query: 'saved' });
            await selectKnowledgeRow(wrapper, 'first');
            let agree!: (value: boolean) => void;
            confirmMock.mockImplementationOnce(
                () => new Promise<boolean>((resolve) => (agree = resolve))
            );
            wrapper.get('[data-testid="knowledge-delete"]').trigger('click');
            await settle();
            await wrapper.setProps(patch);
            await settle();
            const holder = document.activeElement;
            agree(true);
            await settle();
            expect(removeCalls, `the ${label} panel still deleted`).toEqual([]);
            expect(store.has('first')).toBe(true);
            expect(document.activeElement).toBe(holder);
        }
    );

    it('user closes the panel and returns to the same reply before the prompt answers, so the yes is spent', async () => {
        const wrapper = await openKnowledge({ query: 'saved' });
        await selectKnowledgeRow(wrapper, 'first');
        let agree!: (value: boolean) => void;
        confirmMock.mockImplementationOnce(
            () => new Promise<boolean>((resolve) => (agree = resolve))
        );
        wrapper.get('[data-testid="knowledge-delete"]').trigger('click');
        await settle();
        wrapper.vm.close();
        expect(wrapper.emitted('update:open')?.at(-1)).toEqual([false]);
        await wrapper.setProps({ open: false });
        await settle();
        wrapper.vm.open();
        await settle();
        expect(wrapper.emitted('update:open')?.at(-1)).toEqual([true]);
        await wrapper.setProps({ open: true });
        await settle();
        await selectKnowledgeRow(wrapper, 'first');
        agree(true);
        await settle();
        // The return is another visit, so only a fresh ask may delete this reply.
        expect(removeCalls).toEqual([]);
        expect(store.has('first')).toBe(true);
        wrapper.get('[data-testid="knowledge-delete"]').trigger('click');
        await settle();
        expect(removeCalls).toEqual(['first']);
        expect(store.has('first')).toBe(false);
    });

    it('user clicks delete twice and one prompt opens', async () => {
        const wrapper = await openKnowledge();
        confirmMock.mockImplementationOnce(
            () => new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 0))
        );
        const button = wrapper.get<HTMLButtonElement>('[data-testid="knowledge-delete"]').element;
        button.click();
        button.click();
        await settle();
        expect(confirmMock).toHaveBeenCalledTimes(1);
    });
});

describe('given a note write changes what the current query matches', () => {
    it('user saves a note and the list lets go of the word it matched before', async () => {
        const wrapper = await openKnowledge({ query: 'independent' });
        await openNoteEditor(wrapper);
        await typeNote('A note without that word');
        noteButton('knowledge-note-save').click();
        await settle();
        expect(rowLabels(wrapper)).toEqual([]);
        expect(searchAttempts).toBeGreaterThan(1);
    });

    /*
     * The query is one only the old note answers, so a list cached from before the write would
     * still show the reply. Each round is parked on its own handle and proven to have entered it.
     */
    it('a re-run of the dropped word asks the provider and stays empty', async () => {
        const wrapper = await openKnowledge({ query: 'independent' });
        await openNoteEditor(wrapper);
        const refresh = armSearchRefresh();
        await typeNote('A note without that word');
        noteButton('knowledge-note-save').click();
        await expectParkedIn(searchParked, refresh);
        refresh.resolve();
        searchGate = null;
        await settle();
        expect(rowLabels(wrapper)).toEqual([]);
        const rerun = armSearchRefresh();
        wrapper.vm.triggerSearch('independent');
        await waitDebounced();
        await expectParkedIn(searchParked, rerun);
        rerun.resolve();
        searchGate = null;
        await settle();
        expect(rowLabels(wrapper)).toEqual([]);
        expect(highlightedId(wrapper)).toBeNull();
    });

    it('user saves a note and the file rows keep their place', async () => {
        mockTauriCommand('quick_search_search_shortcuts', {
            shortcuts: [],
            files: [{ name: '桌面搜索.md', path: 'D:\\文档\\桌面搜索.md', source: 'file' }],
            total_files: 1,
            total_results: 1,
            next_offset: 1,
        });
        const wrapper = await openKnowledge({ query: 'saved' });
        expect(rowLabels(wrapper)[0]).toContain('桌面搜索.md');
        await selectKnowledgeRow(wrapper, 'first');
        await openNoteEditor(wrapper);
        await typeNote('Still the same reply');
        noteButton('knowledge-note-save').click();
        await settle();
        expect(rowLabels(wrapper)[0]).toContain('桌面搜索.md');
        expect(rowLabels(wrapper).join('|')).toContain('first saved reply');
    });

    it('user types a new query while the refresh after a write is still running', async () => {
        const wrapper = await openKnowledge({ query: 'independent' });
        await openNoteEditor(wrapper);
        const refresh = deferredVoid();
        searchGate = refresh;
        await typeNote('A note without that word');
        noteButton('knowledge-note-save').click();
        await settle();
        await wrapper.setProps({ searchQuery: 'second' });
        await waitDebounced();
        refresh.resolve();
        await settle();
        expect(rowLabels(wrapper).join('|')).toContain('second saved reply');
        expect(rowLabels(wrapper).join('|')).not.toContain('first saved reply');
    });
});

describe('given the same query is re-run after a reply changes', () => {
    it('user writes a note in a bare mention and the replies are asked for again', async () => {
        const wrapper = await openKnowledge({ query: '', referenceMode: true });
        await selectKnowledgeRow(wrapper, 'first');
        await openNoteEditor(wrapper);
        const before = searchAttempts;
        await typeNote('A note the mention has to re-read');
        noteButton('knowledge-note-save').click();
        await settle();
        expect(searchAttempts).toBeGreaterThan(before);
        expect(dialog()).toBeNull();
        expect(highlightedId(wrapper)).toBe('first');
        expect(store.get('first')?.note).toBe('A note the mention has to re-read');
        expect(rowLabels(wrapper).join('|')).toContain('first saved reply');
        expect(wrapper.get('[data-testid="knowledge-reader-note"]').text()).toContain(
            'A note the mention has to re-read'
        );
    });

    it('user deletes a reply in a bare mention and the list loses it', async () => {
        const wrapper = await openKnowledge({ query: '', referenceMode: true });
        await selectKnowledgeRow(wrapper, 'first');
        const before = searchAttempts;
        confirmMock.mockResolvedValueOnce(true);
        wrapper.get<HTMLButtonElement>('[data-testid="knowledge-delete"]').element.click();
        await settle();
        expect(searchAttempts).toBeGreaterThan(before);
        expect(rowLabels(wrapper).join('|')).not.toContain('first saved reply');
    });

    it('user moves to another reply while the refresh is running and the refresh follows', async () => {
        const wrapper = await openKnowledge();
        await selectKnowledgeRow(wrapper, 'first');
        await openNoteEditor(wrapper);
        const refresh = armSearchRefresh();
        await typeNote('Written while the reader moved on');
        noteButton('knowledge-note-save').click();
        await expectParkedIn(searchParked, refresh);
        expect(dialog()).toBeNull();
        await moveHighlight(wrapper);
        refresh.resolve();
        searchGate = null;
        await settle();
        expect(highlightedId(wrapper)).toBe('second');
    });

    it('user types a new query while the refresh is running and no old row is carried into it', async () => {
        const wrapper = await openKnowledge();
        await selectKnowledgeRow(wrapper, 'second');
        await openNoteEditor(wrapper);
        const refresh = armSearchRefresh();
        await typeNote('Carried nowhere new');
        noteButton('knowledge-note-save').click();
        await expectParkedIn(searchParked, refresh);
        await wrapper.setProps({ searchQuery: 'reply' });
        await waitDebounced();
        refresh.resolve();
        searchGate = null;
        await settle();
        expect(highlightedId(wrapper)).toBeNull();
        expect(rowLabels(wrapper).join('|')).toContain('first saved reply');
    });

    it('user keeps the reply that is answered after the file rows arrive', async () => {
        mockTauriCommand('quick_search_search_shortcuts', {
            shortcuts: [],
            files: [{ name: '桌面搜索.md', path: 'D:\\文档\\桌面搜索.md', source: 'file' }],
            total_files: 1,
            total_results: 1,
            next_offset: 1,
        });
        const wrapper = await openKnowledge({ query: 'reply' });
        await selectKnowledgeRow(wrapper, 'first');
        await openNoteEditor(wrapper);
        const refresh = armSearchRefresh();
        await typeNote('Answered in the later batch');
        noteButton('knowledge-note-save').click();
        // The file batch is already on screen while the replies are still owed.
        await expectParkedIn(searchParked, refresh);
        expect(rowLabels(wrapper)[0]).toContain('桌面搜索.md');
        refresh.resolve();
        searchGate = null;
        await settle();
        expect(highlightedId(wrapper)).toBe('first');
        expect(rowLabels(wrapper)[0]).toContain('桌面搜索.md');
    });

    it('user re-schedules the same query after a delete and the reply stays gone', async () => {
        const wrapper = await openKnowledge();
        await selectKnowledgeRow(wrapper, 'first');
        confirmMock.mockResolvedValueOnce(true);
        wrapper.get<HTMLButtonElement>('[data-testid="knowledge-delete"]').element.click();
        await settle();
        wrapper.vm.triggerSearch('saved');
        await settle();
        expect(rowLabels(wrapper).join('|')).not.toContain('first saved reply');
    });

    it('user re-schedules the same query after a write and the older note stays gone', async () => {
        const wrapper = await openKnowledge();
        await selectKnowledgeRow(wrapper, 'first');
        await openNoteEditor(wrapper);
        await typeNote('Rewritten note');
        noteButton('knowledge-note-save').click();
        await settle();
        wrapper.vm.triggerSearch('saved');
        await settle();
        await selectKnowledgeRow(wrapper, 'first');
        await openNoteEditor(wrapper);
        expect(noteInput().value).toBe('Rewritten note');
    });
});

/*
 * A file row the user takes during a write's refresh is a choice of their own, whether the
 * pointer moved there or the compact list had already put it there. The late reply batch may
 * neither hand the selection back to the reply nor bring its reader along.
 */
describe('given a file row is chosen while a write refresh is owed', () => {
    it('user right-clicks another file row and the late reply batch leaves it chosen', async () => {
        showFileRows();
        const wrapper = await openKnowledge({ query: 'reply' });
        await selectKnowledgeRow(wrapper, 'first');
        await expandReader(wrapper);
        await openNoteEditor(wrapper);
        const refresh = armSearchRefresh();
        await typeNote('Chosen away during the wait');
        noteButton('knowledge-note-save').click();
        await expectParkedIn(searchParked, refresh);
        expect(highlightedLabel(wrapper)).toBeNull();

        await rightClickRow(wrapper, 'Beta.md');

        expect(contextMenuOpen).toHaveBeenCalledTimes(1);
        expect(contextMenuOpen.mock.calls[0]![1]).toEqual(
            expect.objectContaining({ name: 'Beta.md' })
        );
        expect(highlightedLabel(wrapper)).toBe('Beta.md');

        refresh.resolve();
        searchGate = null;
        await settle();
        expect(highlightedLabel(wrapper)).toBe('Beta.md');
        expect(highlightedId(wrapper)).not.toBe('first');
        expect(wrapper.find('[data-testid="knowledge-reader"]').exists()).toBe(false);
    });

    it('user right-clicks the file row the list already picked and that choice stands', async () => {
        showFileRows();
        const wrapper = await openKnowledge({ query: 'reply', compact: true });
        await selectKnowledgeRow(wrapper, 'first');
        await expandReader(wrapper);
        await openNoteEditor(wrapper);
        const refresh = armSearchRefresh();
        await typeNote('Left on the row the list picked');
        noteButton('knowledge-note-save').click();
        await expectParkedIn(searchParked, refresh);
        expect(highlightedLabel(wrapper)).toBe('Alpha.md');

        await rightClickRow(wrapper, 'Alpha.md');

        expect(contextMenuOpen).toHaveBeenCalledTimes(1);
        wrapper.vm.openContextMenuForItem(9);
        await settle();
        expect(contextMenuOpen).toHaveBeenCalledTimes(1);
        expect(highlightedLabel(wrapper)).toBe('Alpha.md');

        refresh.resolve();
        searchGate = null;
        await settle();
        expect(highlightedLabel(wrapper)).toBe('Alpha.md');
        expect(wrapper.find('[data-testid="knowledge-reader"]').exists()).toBe(false);
    });

    it('user opens the menu from the keyboard on the row the list picked and keeps it', async () => {
        showFileRows();
        const wrapper = await openKnowledge({ query: 'reply', compact: true });
        await selectKnowledgeRow(wrapper, 'first');
        await expandReader(wrapper);
        await openNoteEditor(wrapper);
        const refresh = armSearchRefresh();
        await typeNote('Reached the menu by keyboard');
        noteButton('knowledge-note-save').click();
        await expectParkedIn(searchParked, refresh);
        expect(highlightedLabel(wrapper)).toBe('Alpha.md');

        wrapper.vm.openContextMenuForHighlightedItem();
        await settle();

        expect(contextMenuOpen).toHaveBeenCalledTimes(1);
        expect(highlightedLabel(wrapper)).toBe('Alpha.md');

        refresh.resolve();
        searchGate = null;
        await settle();
        expect(highlightedLabel(wrapper)).toBe('Alpha.md');
        expect(wrapper.find('[data-testid="knowledge-reader"]').exists()).toBe(false);
    });

    it('user collapses the list during the write refresh and no late batch picks a row back', async () => {
        showFileRows();
        const wrapper = await openKnowledge({ query: 'reply', compact: true });
        await selectKnowledgeRow(wrapper, 'first');
        await expandReader(wrapper);
        await openNoteEditor(wrapper);
        const refresh = armSearchRefresh();
        await typeNote('Cleared while the list was owed');
        noteButton('knowledge-note-save').click();
        await expectParkedIn(searchParked, refresh);
        expect(highlightedLabel(wrapper)).toBe('Alpha.md');

        wrapper.vm.collapseToDefault();
        await settle();
        expect(highlightedLabel(wrapper)).toBeNull();

        refresh.resolve();
        searchGate = null;
        await settle();
        expect(rowLabels(wrapper).join('|')).toContain('Alpha.md');
        expect(highlightedLabel(wrapper)).toBeNull();
        expect(wrapper.find('[data-testid="knowledge-reader"]').exists()).toBe(false);

        await wrapper.setProps({ searchQuery: 'saved' });
        await waitDebounced();
        // A query the user typed is a new intent, so the first row is theirs again.
        expect(highlightedLabel(wrapper)).toBe('Alpha.md');
    });

    it('user right-clicks a reply, which has no file menu, and nothing is carried or opened', async () => {
        showFileRows();
        const wrapper = await openKnowledge({ query: 'reply' });
        await selectKnowledgeRow(wrapper, 'first');
        const index = await rightClickRow(wrapper, 'first saved reply');
        expect(contextMenuOpen).not.toHaveBeenCalled();
        expect(highlightedLabel(wrapper)).toBe('first saved reply');
        wrapper.vm.openContextMenuForItem(9);
        await settle();
        expect(contextMenuOpen).not.toHaveBeenCalled();
        expect(highlightedLabel(wrapper)).toBe('first saved reply');
        expect(rowLabels(wrapper)[index]).toContain('first saved reply');
    });
});

describe('given the reply is read in full while a note write refreshes the list', () => {
    it('user closes the full read once the refreshed list lands and the owed read cannot reopen it', async () => {
        const wrapper = await openKnowledge();
        await selectKnowledgeRow(wrapper, 'first');
        await expandReader(wrapper);
        await openNoteEditor(wrapper);
        const refresh = armSearchRefresh();
        const owed = deferredVoid();
        readGate = owed;
        await typeNote('Closed while the list refreshed');
        noteButton('knowledge-note-save').click();
        await expectParkedIn(searchParked, refresh);
        // The write's own loading window is the contract: nothing stale can be activated there.
        expect(wrapper.find('[data-testid="knowledge-reader"]').exists()).toBe(false);
        refresh.resolve();
        searchGate = null;
        await settle();
        expect(readerMode(wrapper)).toBe('full');
        await collapseReader(wrapper);
        const focused = document.activeElement;
        expect(focused).not.toBeNull();
        owed.resolve();
        await settle();
        expect(readerMode(wrapper)).toBe('split');
        expect(document.activeElement).toBe(focused);
    });

    it('user closes and reopens the same reply while the write is still being read and keeps it open', async () => {
        const wrapper = await openKnowledge();
        await selectKnowledgeRow(wrapper, 'first');
        await expandReader(wrapper);
        await openNoteEditor(wrapper);
        const refresh = armSearchRefresh();
        const owed = deferredVoid();
        readGate = owed;
        await typeNote('Reopened by hand');
        noteButton('knowledge-note-save').click();
        await expectParkedIn(searchParked, refresh);
        refresh.resolve();
        searchGate = null;
        await settle();
        await collapseReader(wrapper);
        // Nothing stale may be activated while the fresh text is owed, so the collapsed reader
        // offers no expand entry: the keyboard is the path a real user actually has here.
        expect(
            wrapper.find('[data-testid="knowledge-reader-expand"]').exists(),
            'the collapsed reader offered its expand entry during the owed read'
        ).toBe(false);
        await press(wrapper.get('[data-testid="knowledge-reader"]').element, 'Enter');
        expect(readerMode(wrapper)).toBe('full');
        const before = readCalls.length;
        owed.resolve();
        await settle();
        // The user's own reopening stands, and it is served by the read the write already owed.
        expect(readerMode(wrapper)).toBe('full');
        expect(readCalls.length).toBe(before);
        expect(wrapper.get('[data-testid="knowledge-reader-note"]').text()).toContain(
            'Reopened by hand'
        );
    });

    it('user moves to another reply while the write is still being read and the full read does not follow', async () => {
        const wrapper = await openKnowledge();
        await selectKnowledgeRow(wrapper, 'first');
        await expandReader(wrapper);
        await openNoteEditor(wrapper);
        const refresh = armSearchRefresh();
        const owed = deferredVoid();
        readGate = owed;
        await typeNote('Left for the next reply');
        noteButton('knowledge-note-save').click();
        await expectParkedIn(searchParked, refresh);
        refresh.resolve();
        searchGate = null;
        await settle();
        await moveHighlight(wrapper);
        owed.resolve();
        await settle();
        expect(highlightedId(wrapper)).toBe('second');
        expect(readerMode(wrapper)).toBe('split');
        expect(wrapper.get('[data-testid="knowledge-reader"]').text()).not.toContain(
            'Left for the next reply'
        );
    });

    it('user writes while another editor changes the reply and the newer text is shown', async () => {
        const wrapper = await openKnowledge();
        await selectKnowledgeRow(wrapper, 'first');
        await expandReader(wrapper);
        await openNoteEditor(wrapper);
        const refresh = armSearchRefresh();
        await typeNote('Written before the list caught up');
        noteButton('knowledge-note-save').click();
        await expectParkedIn(searchParked, refresh);
        store.set('first', { ...store.get('first')!, note: 'Written by the other editor' });
        refresh.resolve();
        searchGate = null;
        await settle();
        expect(readerMode(wrapper)).toBe('full');
        expect(wrapper.get('[data-testid="knowledge-reader-note"]').text()).toContain(
            'Written by the other editor'
        );
        expect(wrapper.get('[data-testid="knowledge-reader-note"]').text()).not.toContain(
            'Written before the list caught up'
        );
    });
});

/*
 * The refresh a write starts can outlive the surface that asked for it, and a second round can
 * start while the first is still owed. Each round owns its own carry, and only the user's own
 * decision may bring a full read back.
 */
describe('given a write outlives the refresh it started', () => {
    function openEvents(wrapper: Panel) {
        return (wrapper.emitted('update:open') ?? []).map((event) => event[0]);
    }

    it('the user types another query while the write refresh is owed', async () => {
        const wrapper = await openKnowledge({ query: 'saved' });
        await selectKnowledgeRow(wrapper, 'first');
        await openNoteEditor(wrapper);
        const older = armSearchRefresh();
        await typeNote('Rewritten once');
        noteButton('knowledge-note-save').click();
        await expectParkedIn(searchParked, older);
        const newer = armSearchRefresh();
        await wrapper.setProps({ searchQuery: 'second original' });
        await waitDebounced();
        await expectParkedIn(searchParked, newer);
        // The newer query answers first, so only the list it found is on screen.
        newer.resolve();
        searchGate = null;
        await settle();
        expect(rowLabels(wrapper).join('|')).not.toContain('first saved reply');
        // The write's round arrives late and has to let go of the query the user already left.
        older.resolve();
        await settle();
        expect(rowLabels(wrapper).join('|')).not.toContain('first saved reply');
        expect(highlightedId(wrapper)).not.toBe('first');
        expect(store.get('first')?.note).toBe('Rewritten once');
    });

    it('the panel closes while the write refresh is owed', async () => {
        const wrapper = await openKnowledge();
        await selectKnowledgeRow(wrapper, 'first');
        await expandReader(wrapper);
        await openNoteEditor(wrapper);
        const refresh = armSearchRefresh();
        await typeNote('Saved after the panel went away');
        noteButton('knowledge-note-save').click();
        await expectParkedIn(searchParked, refresh);
        await wrapper.setProps({ open: false });
        const emitted = openEvents(wrapper).length;
        refresh.resolve();
        searchGate = null;
        await settle();
        expect(openEvents(wrapper).length).toBe(emitted);
        expect(wrapper.find('[data-testid="knowledge-reader"]').exists()).toBe(false);
    });

    it('the panel is disabled while the write refresh is owed', async () => {
        const wrapper = await openKnowledge();
        await selectKnowledgeRow(wrapper, 'first');
        await openNoteEditor(wrapper);
        const before = rowLabels(wrapper).join('|');
        const refresh = armSearchRefresh();
        await typeNote('Rewritten while disabled');
        noteButton('knowledge-note-save').click();
        await expectParkedIn(searchParked, refresh);
        store.delete('second');
        await wrapper.setProps({ enabled: false });
        refresh.resolve();
        searchGate = null;
        await settle();
        expect(rowLabels(wrapper).join('|')).toBe(before);
        expect(store.get('first')?.note).toBe('Rewritten while disabled');
    });

    it('the surface hands off while the write refresh is owed', async () => {
        const wrapper = await openKnowledge();
        await selectKnowledgeRow(wrapper, 'first');
        await openNoteEditor(wrapper);
        const before = rowLabels(wrapper).join('|');
        const refresh = armSearchRefresh();
        await typeNote('Rewritten during the handoff');
        noteButton('knowledge-note-save').click();
        await expectParkedIn(searchParked, refresh);
        store.delete('second');
        await wrapper.setProps({ handoff: true });
        refresh.resolve();
        searchGate = null;
        await settle();
        expect(rowLabels(wrapper).join('|')).toBe(before);
    });

    it('the panel is unmounted while the write refresh is owed', async () => {
        const wrapper = await openKnowledge();
        await selectKnowledgeRow(wrapper, 'first');
        await openNoteEditor(wrapper);
        const refresh = armSearchRefresh();
        await typeNote('Rewritten after unmount');
        noteButton('knowledge-note-save').click();
        await expectParkedIn(searchParked, refresh);
        release(wrapper);
        const attempts = searchAttempts;
        const reads = readCalls.length;
        refresh.resolve();
        searchGate = null;
        await settle();
        expect(searchAttempts).toBe(attempts);
        expect(readCalls.length).toBe(reads);
        expect(store.get('first')?.note).toBe('Rewritten after unmount');
    });

    it('another window deletes the reply during the refresh', async () => {
        const wrapper = await openKnowledge();
        await selectKnowledgeRow(wrapper, 'first');
        await expandReader(wrapper);
        await openNoteEditor(wrapper);
        const refresh = armSearchRefresh();
        await typeNote('Saved while another window deleted it');
        noteButton('knowledge-note-save').click();
        await expectParkedIn(searchParked, refresh);
        store.delete('first');
        refresh.resolve();
        searchGate = null;
        await settle();
        expect(rowLabels(wrapper).join('|')).not.toContain('first saved reply');
        // A reply another window deleted cannot be the one the write reopens.
        expect(highlightedId(wrapper)).not.toBe('first');
        expect(wrapper.find('[data-testid="knowledge-reader"]').exists()).toBe(false);
        await selectKnowledgeRow(wrapper, 'second');
        expect(readerMode(wrapper)).toBe('split');
        expect(wrapper.get('[data-testid="knowledge-reader"]').text()).not.toContain(
            'Saved while another window deleted it'
        );
    });

    it('the user leaves the reply for another one and returns while its read is still owed', async () => {
        const wrapper = await openKnowledge();
        await selectKnowledgeRow(wrapper, 'first');
        await expandReader(wrapper);
        await openNoteEditor(wrapper);
        const refresh = armSearchRefresh();
        const owed = deferredVoid();
        readGate = owed;
        await typeNote('Came back to nothing');
        noteButton('knowledge-note-save').click();
        await expectParkedIn(searchParked, refresh);
        refresh.resolve();
        searchGate = null;
        await settle();
        // The reopened reply is being read, which is what the leaving has to interrupt.
        await expectParkedIn(readParked, owed);
        await selectKnowledgeRow(wrapper, 'second');
        expect(highlightedId(wrapper)).toBe('second');
        expect(readerMode(wrapper)).toBe('split');
        await selectKnowledgeRow(wrapper, 'first');
        expect(highlightedId(wrapper)).toBe('first');
        expect(readerMode(wrapper)).toBe('split');
        owed.resolve();
        await settle();
        // The write's read may not finish over the reply the user came back to by hand.
        expect(readerMode(wrapper)).toBe('split');
        expect(wrapper.get('[data-testid="knowledge-reader"]').text()).not.toContain(
            'second original passage'
        );
    });

    it('the list re-sorts under the full reader without the user moving and the reply stays open', async () => {
        const wrapper = await openKnowledge();
        await selectKnowledgeRow(wrapper, 'first');
        await expandReader(wrapper);
        await openNoteEditor(wrapper);
        const refresh = armSearchRefresh();
        await typeNote('Rewritten without a move');
        noteButton('knowledge-note-save').click();
        await expectParkedIn(searchParked, refresh);
        // The same replies answer in the other order, which is not a reading decision.
        const reordered = store.get('first')!;
        store.delete('first');
        store.set('first', reordered);
        refresh.resolve();
        searchGate = null;
        await settle();
        expect(
            wrapper.findAll('[data-slot="result-item-label"]').map((label) => label.text())
        ).toEqual(['second saved reply', 'first saved reply']);
        expect(highlightedId(wrapper)).toBe('first');
        expect(readerMode(wrapper)).toBe('full');
        expect(wrapper.get('[data-testid="knowledge-reader-note"]').text()).toContain(
            'Rewritten without a move'
        );
    });

    it('the user leaves for another query and comes back', async () => {
        const wrapper = await openKnowledge();
        await selectKnowledgeRow(wrapper, 'first');
        await expandReader(wrapper);
        await openNoteEditor(wrapper);
        const refresh = armSearchRefresh();
        await typeNote('Away and back');
        noteButton('knowledge-note-save').click();
        await expectParkedIn(searchParked, refresh);
        await wrapper.setProps({ searchQuery: 'passage' });
        await waitDebounced();
        refresh.resolve();
        searchGate = null;
        await settle();
        // The write's answer arrives on a query the user already left, so nothing is readable.
        expect(wrapper.find('[data-testid="knowledge-reader"]').exists()).toBe(false);
        await wrapper.setProps({ searchQuery: 'saved' });
        await waitDebounced();
        expect(wrapper.find('[data-testid="knowledge-reader"]').exists()).toBe(false);
        await selectKnowledgeRow(wrapper, 'first');
        expect(readerMode(wrapper)).toBe('split');
        expect(rowLabels(wrapper).join('|')).toContain('first saved reply');
    });
});
