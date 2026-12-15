import { closeTestDatabases } from '@tests/database/sqliteHarness';
import { mountComposable } from '@tests/utils/composables';
import { createTestSearchHost } from '@tests/utils/searchHost';
import { createSettingsWindowFixture } from '@tests/utils/settingsWindow';
import { mockTauriCommand } from '@tests/utils/tauri';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, nextTick, ref } from 'vue';

import type { PendingToolApproval } from '@/app/api/agent/history';
import type { SearchSurfaceCommandEvent } from '@/app/api/search/events';
import { type KnowledgeReadResult, searchApiKey } from '@/app/api/search/queries';
import { settingsApiKey } from '@/app/api/settings/preferences';
import { createDefaultSearchKeybindings } from '@/config/searchKeybindings';
import { setLocale } from '@/i18n';
import QuickSearchPanel from '@/views/SearchView/components/QuickSearchPanel/index.vue';
import type { SearchOverlaySurfaceType } from '@/views/SearchView/composables/searchInteraction';
import {
    useSearchKeyboard,
    useSearchPageController,
} from '@/views/SearchView/composables/useSearchPage';
import type { QuickSearchHandle } from '@/views/SearchView/types';

// The reply dialogs teleport into the settings shell, so they have to leave before that fixture
// does; an automatic unmount after teardown detaches the teleport anchor instead.
const live = new Set<{ unmount: () => void }>();

function track<T extends { unmount: () => void }>(wrapper: T): T {
    live.add(wrapper);
    return wrapper;
}

let preferences: ReturnType<typeof createSettingsWindowFixture>;
let card: HTMLDivElement;
let editor: HTMLInputElement;
let notifyResize: () => void;
let store: Map<string, KnowledgeReadResult>;
const keyboardCleanups: (() => void)[] = [];

function reply(id: string): KnowledgeReadResult {
    return {
        id,
        title: `${id} saved reply`,
        openUrl: `https://linux.do/t/topic/123/${id}`,
        siteInstance: 'linux.do',
        author: 'Original author',
        body: `${id} original passage`,
        note: `${id} independent note`,
        contentHash: `hash-${id}`,
        coverage: 'excerpt',
        selectorKind: 'post',
        selectorValue: id,
        savedAt: '2026-12-01T00:00:00.000Z',
    };
}

function createHost() {
    return createTestSearchHost({
        knowledge: {
            async search(query) {
                return [...store.values()].filter((item) =>
                    [item.title, item.body, item.note].some((text) => text?.includes(query))
                );
            },
        },
        readKnowledge: async (id) => store.get(id) ?? null,
        updateKnowledgeNote: async (id, note, expectedNote) => {
            const current = store.get(id);
            if (!current) return { status: 'unavailable' };
            if (current.note !== expectedNote) return { status: 'conflict', item: current };
            const next = { ...current, note };
            store.set(id, next);
            return { status: 'updated', item: next };
        },
        removeKnowledge: async (id) => {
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

async function openKnowledge(query = 'saved') {
    const host = createHost();
    const wrapper = track(
        mount(QuickSearchPanel, {
            props: { open: true, searchQuery: query, compact: false, referenceMode: false },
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

/** The confirm is mounted by the real composable, so its layer is found by role. */
function confirmLayer(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[role="alertdialog"][data-state="open"]');
}

function openPrompts() {
    return document.querySelectorAll('[role="alertdialog"][data-state="open"]');
}

function confirmButton(label: string): HTMLButtonElement {
    const button = [...(confirmLayer()?.querySelectorAll('button') ?? [])].find((entry) =>
        (entry.textContent ?? '').trim().toLowerCase().includes(label.toLowerCase())
    );
    expect(button, `${label} is missing from the prompt`).not.toBeUndefined();
    return button!;
}

/** Every prompt is answered, so the modal layer releases the document before the next test. */
async function dismissPrompt() {
    if (!confirmLayer()) return;
    confirmButton('Cancel').click();
    await settle();
}

function noteInput(): HTMLTextAreaElement {
    const found = document.querySelector<HTMLTextAreaElement>(
        '[data-knowledge-note-dialog] [data-testid="knowledge-note-input"]'
    );
    expect(found, 'the note editor is missing').not.toBeNull();
    return found!;
}

async function typeNote(text: string) {
    const input = noteInput();
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
}

/** An approval that is ready to take Enter, so the fixture can tell approval from attention. */
const BACKGROUND_APPROVAL: PendingToolApproval = {
    callId: 'call-1',
    messageId: 'message-1',
    title: 'Run a command',
    description: 'The agent wants to run a command.',
    command: 'npm test',
    riskLabel: 'Medium',
    reason: 'It touches the repository',
    approveLabel: 'Approve',
    rejectLabel: 'Reject',
    enterHint: 'Enter approves',
    escHint: 'Esc rejects',
    keyboardApproveAt: 0,
    decisionId: 'decision-1',
};

interface KeyboardHost {
    sent: string[];
    hidden: string[];
    routed: string[];
    approvalActions: string[];
    overlayHides: string[];
    forwarded: string[];
    setApproval: (value: PendingToolApproval | null) => void;
    setOverlay: (value: SearchOverlaySurfaceType | null) => void;
    routeSurfaceCommand: (payload: SearchSurfaceCommandEvent) => boolean;
}

/** The keys the window router would otherwise take, recorded instead of acted on. */
async function installWindowKeyboard(panel: QuickSearchHandle): Promise<KeyboardHost> {
    const sent: string[] = [];
    const hidden: string[] = [];
    const routed: string[] = [];
    const approvalActions: string[] = [];
    const overlayHides: string[] = [];
    const forwarded: string[] = [];
    const pendingToolApproval = ref<PendingToolApproval | null>(null);
    let overlay: SearchOverlaySurfaceType | null = null;
    const mounted = await mountComposable(
        () => {
            const controller = useSearchPageController({
                searchBar: ref(undefined),
                quickSearchPanel: ref(panel),
                quickSearchOpen: ref(true),
                conversationPanel: ref(undefined),
            });
            const keyboard = useSearchKeyboard({
                viewReady: ref(true),
                queryText: ref('Keep this draft'),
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
                searchKeybindings: ref(createDefaultSearchKeybindings()),
                pendingToolApproval,
                approvePendingToolApproval: (callId) => {
                    approvalActions.push(`approve:${callId ?? ''}`);
                    return true;
                },
                rejectPendingToolApproval: (callId) => {
                    approvalActions.push(`reject:${callId ?? ''}`);
                    return true;
                },
                promptPendingToolApprovalAttention: () => {
                    approvalActions.push('attention');
                },
                getActiveOverlaySurface: () => overlay,
                isQuickSearchOpen: computed(() => true),
                shouldTriggerQuickSearch: () => true,
                sessionHistoryOverlayOpen: ref(false),
                // A suppressed key that would reach an overlay is recorded, not silently dropped.
                forwardOverlayKeydown: (key) => {
                    forwarded.push(key);
                },
                hideAllOverlays: async () => {
                    overlayHides.push('hide-all');
                },
                hideSearchWindow: async () => {
                    hidden.push('hide');
                },
                navigateInputHistory: () => 'ignored',
                closeModelDropdown: async () => {},
                toggleWindowMaximize: async () => {},
                handleSearchKeybindingAction: (actionId) => {
                    routed.push(actionId);
                },
                handleSubmit: async (text) => {
                    sent.push(text);
                },
                clearAll: () => {},
                cancelRequest: () => {},
                clearSession: () => {},
            });
            return { routeSurfaceCommand: keyboard.routeSearchSurfaceCommand };
        },
        (app) => app.use(createPinia())
    );
    keyboardCleanups.push(mounted.unmount);
    return {
        sent,
        hidden,
        routed,
        approvalActions,
        overlayHides,
        forwarded,
        setApproval: (value) => {
            pendingToolApproval.value = value;
        },
        setOverlay: (value) => {
            overlay = value;
        },
        routeSurfaceCommand: (payload) => mounted.result!.routeSurfaceCommand(payload),
    };
}

beforeEach(async () => {
    // Leftovers belong to finished cases, so clearing them here keeps the last unmount intact.
    document.body.innerHTML = '';
    preferences = createSettingsWindowFixture();
    await preferences.initialize();
    setLocale('en-US');
    store = new Map([
        ['first', reply('first')],
        ['second', reply('second')],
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
    // The wrappers leave before the fixture that hosts their teleported dialogs.
    const mounted = [...live];
    live.clear();
    mounted.forEach((wrapper) => wrapper.unmount());
    keyboardCleanups.splice(0).forEach((cleanup) => cleanup());
    preferences.dispose();
    closeTestDatabases();
    vi.unstubAllGlobals();
});

describe('given the window router listens while a confirm is open', () => {
    it('user presses Enter in the draft and the router still submits it', async () => {
        // No reply is selected and no prompt is up, so this proves the router is live.
        const wrapper = await openKnowledge('nothing matches this query');
        const { sent } = await installWindowKeyboard(wrapper.vm as unknown as QuickSearchHandle);
        expect(wrapper.find('[data-testid="knowledge-reader"]').exists()).toBe(false);
        const event = await press(editor, 'Enter');
        expect(event.defaultPrevented).toBe(true);
        expect(sent).toEqual(['Keep this draft']);
    });

    it('user presses Enter while the delete prompt is open and the search stays silent', async () => {
        const wrapper = await openKnowledge();
        const { sent, hidden } = await installWindowKeyboard(
            wrapper.vm as unknown as QuickSearchHandle
        );
        wrapper.get('[data-testid="knowledge-delete"]').trigger('click');
        await settle();
        expect(confirmLayer()).not.toBeNull();
        await press(confirmLayer()!, 'Enter');
        expect(sent).toEqual([]);
        expect(hidden).toEqual([]);
        expect(editor.value).toBe('before @saved after');
        expect(wrapper.emitted('knowledgeReference')).toBeUndefined();
        expect(wrapper.find('[data-testid="knowledge-reader"]').exists()).toBe(true);
        expect(store.has('first')).toBe(true);
        await dismissPrompt();
    });

    it('user presses Tab while the delete prompt is open and no citation lands in the draft', async () => {
        const wrapper = await openKnowledge();
        const { sent } = await installWindowKeyboard(wrapper.vm as unknown as QuickSearchHandle);
        wrapper.get('[data-testid="knowledge-delete"]').trigger('click');
        await settle();
        const focused = document.activeElement ?? confirmLayer()!;
        await press(focused, 'Tab');
        expect(sent).toEqual([]);
        expect(editor.value).toBe('before @saved after');
        expect(wrapper.emitted('knowledgeReference')).toBeUndefined();
        expect(confirmLayer()).not.toBeNull();
        await dismissPrompt();
    });

    it('user presses Escape while the delete prompt is open and the prompt answers alone', async () => {
        const wrapper = await openKnowledge();
        const { sent, hidden } = await installWindowKeyboard(
            wrapper.vm as unknown as QuickSearchHandle
        );
        wrapper.get('[data-testid="knowledge-delete"]').trigger('click');
        await settle();
        await press(confirmLayer()!, 'Escape');
        expect(sent).toEqual([]);
        expect(hidden).toEqual([]);
        expect(confirmLayer()).toBeNull();
        expect(store.has('first')).toBe(true);
        expect(wrapper.find('[data-testid="knowledge-reader"]').exists()).toBe(true);
        await dismissPrompt();
    });

    it('user confirms the prompt with its own button and the reply is deleted', async () => {
        const wrapper = await openKnowledge();
        wrapper.get('[data-testid="knowledge-delete"]').trigger('click');
        await settle();
        confirmButton('Delete').click();
        await settle();
        expect(store.has('first')).toBe(false);
        expect(confirmLayer()).toBeNull();
        const labels = wrapper.findAll('[data-slot="result-item"]').map((row) => row.text());
        expect(labels.join('|')).toContain('second saved reply');
        expect(labels.join('|')).not.toContain('first saved reply');
    });

    it('user presses Enter in the draft while the delete prompt is open and nothing submits', async () => {
        const wrapper = await openKnowledge();
        const { sent } = await installWindowKeyboard(wrapper.vm as unknown as QuickSearchHandle);
        wrapper.get('[data-testid="knowledge-delete"]').trigger('click');
        await settle();
        await press(editor, 'Enter');
        expect(sent).toEqual([]);
        expect(confirmLayer()).not.toBeNull();
        expect(store.has('first')).toBe(true);
        await dismissPrompt();
    });

    it('user presses Escape in the note and the discard prompt is the only answer', async () => {
        const wrapper = await openKnowledge();
        const { sent, hidden } = await installWindowKeyboard(
            wrapper.vm as unknown as QuickSearchHandle
        );
        wrapper.get<HTMLButtonElement>('[data-testid="knowledge-note-edit"]').element.click();
        await settle();
        await typeNote('Typed and unsaved');
        await press(noteInput(), 'Escape');
        expect(confirmLayer()).not.toBeNull();
        expect(document.querySelector('[data-knowledge-note-dialog]')).not.toBeNull();
        expect(noteInput().value).toBe('Typed and unsaved');
        expect(sent).toEqual([]);
        expect(hidden).toEqual([]);
        await dismissPrompt();
    });

    it.each(['Enter', 'Tab', 'Escape'])(
        'user presses %s in the discard prompt and the editor behind it survives',
        async (key) => {
            const wrapper = await openKnowledge();
            const { sent, hidden } = await installWindowKeyboard(
                wrapper.vm as unknown as QuickSearchHandle
            );
            wrapper.get<HTMLButtonElement>('[data-testid="knowledge-note-edit"]').element.click();
            await settle();
            await typeNote('Typed and unsaved');
            await press(noteInput(), 'Escape');
            const prompt = confirmLayer();
            expect(prompt, 'the discard prompt did not open').not.toBeNull();
            await press(prompt!, key);
            expect(sent).toEqual([]);
            expect(hidden).toEqual([]);
            expect(openPrompts().length).toBeLessThanOrEqual(1);
            expect(editor.value).toBe('before @saved after');
            expect(wrapper.emitted('knowledgeReference')).toBeUndefined();
            expect(document.querySelector('[data-knowledge-note-dialog]')).not.toBeNull();
            expect(noteInput().value).toBe('Typed and unsaved');
            expect(store.get('first')?.note).toBe('first independent note');
            await dismissPrompt();
        }
    );

    it('user is mid input method and Escape opens no prompt', async () => {
        const wrapper = await openKnowledge();
        const { sent } = await installWindowKeyboard(wrapper.vm as unknown as QuickSearchHandle);
        wrapper.get<HTMLButtonElement>('[data-testid="knowledge-note-edit"]').element.click();
        await settle();
        await typeNote('Composing text');
        for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
            await press(noteInput(), 'Escape', init);
        }
        expect(confirmLayer()).toBeNull();
        expect(document.querySelector('[data-knowledge-note-dialog]')).not.toBeNull();
        expect(noteInput().value).toBe('Composing text');
        expect(sent).toEqual([]);
    });
});

describe('given a knowledge modal is foreground while the background changes', () => {
    it('user has no modal and the native accelerator still reaches its handler', async () => {
        const wrapper = await openKnowledge('nothing matches this query');
        const keyboard = await installWindowKeyboard(wrapper.vm as unknown as QuickSearchHandle);
        expect(
            keyboard.routeSurfaceCommand({
                actionId: 'search.settings.open',
                shortcut: 'Mod+,',
                source: 'webview2-accelerator',
            })
        ).toBe(true);
        expect(keyboard.routed).toEqual(['search.settings.open']);
    });

    it('user has a reply selected but no modal and the waiting approval still takes Enter', async () => {
        const wrapper = await openKnowledge();
        const keyboard = await installWindowKeyboard(wrapper.vm as unknown as QuickSearchHandle);
        keyboard.setApproval(BACKGROUND_APPROVAL);
        expect(wrapper.find('[data-testid="knowledge-reader"]').exists()).toBe(true);
        await press(editor, 'Enter');
        expect(keyboard.approvalActions).toEqual(['approve:call-1']);
        expect(keyboard.sent).toEqual([]);
    });

    /** The modal is already foreground when the background changes, which is the real ordering. */
    async function pressInNoteAfter(key: string, setBackground: (keyboard: KeyboardHost) => void) {
        const wrapper = await openKnowledge();
        const keyboard = await installWindowKeyboard(wrapper.vm as unknown as QuickSearchHandle);
        wrapper.get<HTMLButtonElement>('[data-testid="knowledge-note-edit"]').element.click();
        await settle();
        setBackground(keyboard);
        await typeNote('Foreground draft');
        await press(noteInput(), key);
        expect(keyboard.sent).toEqual([]);
        expect(keyboard.hidden).toEqual([]);
        expect(keyboard.approvalActions).toEqual([]);
        expect(keyboard.overlayHides).toEqual([]);
        expect(keyboard.forwarded).toEqual([]);
        expect(wrapper.emitted('knowledgeReference')).toBeUndefined();
        expect(document.querySelector('[data-knowledge-note-dialog]')).not.toBeNull();
        expect(noteInput().value).toBe('Foreground draft');
        expect(store.get('first')?.note).toBe('first independent note');
        await dismissPrompt();
    }

    it.each(['Enter', 'Tab', 'Escape'])(
        'user presses %s in the note that opened before an approval appeared',
        async (key) => {
            await pressInNoteAfter(key, (keyboard) => keyboard.setApproval(BACKGROUND_APPROVAL));
        }
    );

    it.each(['Enter', 'Tab', 'Escape'])(
        'user presses %s in the note that opened before an overlay appeared',
        async (key) => {
            await pressInNoteAfter(key, (keyboard) =>
                keyboard.setOverlay('session-history-surface')
            );
        }
    );

    it.each(['Enter', 'Tab', 'Escape'])(
        'user presses %s in the note while an approval and an overlay wait behind it',
        async (key) => {
            await pressInNoteAfter(key, (keyboard) => {
                keyboard.setApproval(BACKGROUND_APPROVAL);
                keyboard.setOverlay('session-history-surface');
            });
        }
    );

    it('user opens the accelerator while the note is up and the modal keeps the window', async () => {
        const wrapper = await openKnowledge();
        const keyboard = await installWindowKeyboard(wrapper.vm as unknown as QuickSearchHandle);
        keyboard.setApproval(BACKGROUND_APPROVAL);
        wrapper.get<HTMLButtonElement>('[data-testid="knowledge-note-edit"]').element.click();
        await settle();
        expect(
            keyboard.routeSurfaceCommand({
                actionId: 'search.settings.open',
                shortcut: 'Mod+,',
                source: 'webview2-accelerator',
            })
        ).toBe(false);
        expect(keyboard.routed).toEqual([]);
        expect(keyboard.approvalActions).toEqual([]);
        await press(noteInput(), 'Escape');
        await dismissPrompt();
    });

    it('user answers the delete prompt while an overlay waits and only the prompt moves', async () => {
        const wrapper = await openKnowledge();
        const keyboard = await installWindowKeyboard(wrapper.vm as unknown as QuickSearchHandle);
        keyboard.setApproval(BACKGROUND_APPROVAL);
        keyboard.setOverlay('model-dropdown-surface');
        wrapper.get('[data-testid="knowledge-delete"]').trigger('click');
        await settle();
        expect(confirmLayer()).not.toBeNull();
        await press(confirmLayer()!, 'Escape');
        await settle();
        expect(confirmLayer()).toBeNull();
        expect(keyboard.hidden).toEqual([]);
        expect(keyboard.sent).toEqual([]);
        expect(keyboard.approvalActions).toEqual([]);
        expect(store.has('first')).toBe(true);
        expect(wrapper.find('[data-testid="knowledge-reader"]').exists()).toBe(true);
    });

    // Without a modal in front, the same hooks do fire, so the modal cases above are not vacuous.
    it('user has an overlay and no modal, so the router still takes its keys', async () => {
        const wrapper = await openKnowledge('nothing matches this query');
        const keyboard = await installWindowKeyboard(wrapper.vm as unknown as QuickSearchHandle);
        keyboard.setOverlay('session-history-surface');
        expect(document.querySelector('[data-knowledge-note-dialog]')).toBeNull();
        expect(confirmLayer()).toBeNull();
        await press(editor, 'ArrowDown');
        expect(keyboard.forwarded).toEqual(['ArrowDown']);
        await press(editor, 'Escape');
        expect(keyboard.overlayHides).toEqual(['hide-all']);
        expect(keyboard.hidden).toEqual([]);
        expect(keyboard.sent).toEqual([]);
    });

    it('user opens the accelerator over a delete prompt and the window is routable again after it', async () => {
        const wrapper = await openKnowledge();
        const keyboard = await installWindowKeyboard(wrapper.vm as unknown as QuickSearchHandle);
        wrapper.get('[data-testid="knowledge-delete"]').trigger('click');
        await settle();
        // Only the prompt's declared depth is up here, so this is the depth branch being tested.
        expect(confirmLayer()).not.toBeNull();
        expect(document.querySelector('[data-knowledge-note-dialog]')).toBeNull();
        expect(
            keyboard.routeSurfaceCommand({
                actionId: 'search.settings.open',
                shortcut: 'Mod+,',
                source: 'webview2-accelerator',
            })
        ).toBe(false);
        expect(keyboard.routed).toEqual([]);
        expect(keyboard.overlayHides).toEqual([]);
        expect(keyboard.forwarded).toEqual([]);
        await dismissPrompt();
        expect(confirmLayer()).toBeNull();
        expect(
            keyboard.routeSurfaceCommand({
                actionId: 'search.settings.open',
                shortcut: 'Mod+,',
                source: 'webview2-accelerator',
            })
        ).toBe(true);
        expect(keyboard.routed).toEqual(['search.settings.open']);
        expect(store.has('first')).toBe(true);
    });
});
