import { mountComposable } from '@tests/utils/composables';
import { useTestPrivacyWindow } from '@tests/utils/privacyWindow';
import { createTestSearchHost } from '@tests/utils/searchHost';
import { installSkillCommands, skillFile } from '@tests/utils/skills';
import { mockTauriCommand } from '@tests/utils/tauri';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { computed, defineComponent, h, ref } from 'vue';

import type { PendingToolApproval, SessionMessage } from '@/app/api/agent/history';
import { searchApiKey } from '@/app/api/search/queries';
import { settingsApiKey } from '@/app/api/settings/preferences';
import { assembleSettingsWindow } from '@/app/composition/settings';
import { MessageScroller } from '@/components/ui/message-scroller';
import { createDefaultSearchKeybindings } from '@/config/searchKeybindings';
import ConversationPanel from '@/views/SearchView/components/ConversationPanel/index.vue';
import SearchBar from '@/views/SearchView/components/SearchBar/index.vue';
import type { UseSearchKeyboardOptions } from '@/views/SearchView/composables/searchInteraction';
import {
    useSearchKeyboard,
    useSearchPageController,
} from '@/views/SearchView/composables/useSearchPage';
import type {
    ConversationPanelHandle,
    PendingRequest,
    SearchBarHandle,
    SearchPageController,
} from '@/views/SearchView/types';

vi.mock('@/stores/askUser', () => ({
    useAskUserStore: () => ({ current: null }),
}));

function createControllerStub(): SearchPageController {
    return {
        focusConversation: vi.fn(),
        scrollConversationToLatest: vi.fn(() => false),
        focusSearchInput: vi.fn().mockResolvedValue(undefined),
        loadActiveModel: vi.fn().mockResolvedValue(undefined),
        prefetchModelDropdownData: vi.fn().mockResolvedValue(undefined),
        invalidateModelDropdownData: vi.fn(),
        prepareModelDropdownOpen: vi.fn().mockResolvedValue(undefined),
        selectModelFromDropdown: vi.fn().mockResolvedValue({ modelId: null, providerId: null }),
        getModelDropdownAnchor: vi.fn(() => null),
        getModelDropdownContext: vi.fn(() => ({
            activeModelId: null,
            activeProviderId: null,
            selectedModelId: null,
            selectedProviderId: null,
            models: [],
        })),
        isQuickSearchOpen: vi.fn(() => false),
        isQuickSearchItemHighlighted: vi.fn(() => false),
        isSkillAutocompleteOpen: () => false,
        isSkillAutocompleteActive: () => false,
        closeSkillAutocomplete: vi.fn(),
        hasInputContent: () => false,
        openQuickSearch: vi.fn(),
        closeQuickSearch: vi.fn(),
        settleQuickSearchInteraction: vi.fn(),
        moveQuickSearchSelection: vi.fn(),
        openHighlightedQuickSearchItem: vi.fn().mockResolvedValue(undefined),
        triggerQuickSearch: vi.fn(),
        goToPageQuickSearch: vi.fn(),
        goToNextPageQuickSearch: vi.fn(),
        goToPreviousPageQuickSearch: vi.fn(),
        openQuickSearchContextMenu: vi.fn(),
        toggleQuickSearchView: vi.fn(),
        collapseQuickSearch: vi.fn(),
        isQuickSearchContextMenuOpen: vi.fn(() => false),
        closeQuickSearchContextMenu: vi.fn(),
    };
}

function createOptions({
    modelDropdownOpen = false,
    sessionHistoryOpen = false,
}: {
    modelDropdownOpen?: boolean;
    sessionHistoryOpen?: boolean;
} = {}): UseSearchKeyboardOptions {
    return {
        viewReady: ref(true),
        queryText: ref(''),
        attachments: ref([]),
        cursorContext: ref({
            isMultiLine: false,
            cursorAtStart: true,
            cursorAtTextStart: true,
            cursorAtEnd: true,
        }),
        modelOverride: ref({ modelId: null, providerId: null }),
        modelDropdownState: ref({ isOpen: modelDropdownOpen }),
        controller: createControllerStub(),
        sessionHistory: ref<SessionMessage[]>([]),
        pendingRequest: ref<PendingRequest | null>(null),
        isLoading: ref(false),
        pendingToolApproval: ref<PendingToolApproval | null>(null),
        approvePendingToolApproval: vi.fn(() => false),
        rejectPendingToolApproval: vi.fn(() => false),
        promptPendingToolApprovalAttention: vi.fn(),
        getActiveOverlaySurface: vi.fn(() => null),
        isQuickSearchOpen: computed(() => false),
        shouldTriggerQuickSearch: vi.fn(() => false),
        sessionHistoryOverlayOpen: ref(sessionHistoryOpen),
        hideAllOverlays: vi.fn().mockResolvedValue(undefined),
        hideSearchWindow: vi.fn().mockResolvedValue(undefined),
        navigateInputHistory: vi.fn(() => 'ignored' as const),
        closeModelDropdown: vi.fn().mockResolvedValue(undefined),
        toggleWindowMaximize: vi.fn().mockResolvedValue(undefined),
        handleSubmit: vi.fn().mockResolvedValue(undefined),
        cancelPendingRequest: vi.fn(() => true),
        cancelLatestPendingMessage: vi.fn(() => true),
        clearAll: vi.fn(),
        cancelRequest: vi.fn(),
        clearSession: vi.fn(),
    };
}

describe('given older output with focus elsewhere in the search window', () => {
    useTestPrivacyWindow();
    const rangeDescriptors = ['getClientRects', 'getBoundingClientRect'].map((name) => ({
        name,
        descriptor: Object.getOwnPropertyDescriptor(Range.prototype, name),
    }));
    beforeEach(() => {
        Object.defineProperties(Range.prototype, {
            getClientRects: { configurable: true, value: () => [] },
            getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
        });
    });
    afterEach(() => {
        document.body.innerHTML = '';
        for (const { name, descriptor } of rangeDescriptors) {
            if (descriptor) Object.defineProperty(Range.prototype, name, descriptor);
            else Reflect.deleteProperty(Range.prototype, name);
        }
    });

    async function openConversation(draft = '', modelOnly = false) {
        mockTauriCommand('database_query', { rows: [], rowsAffected: 0, lastInsertId: null });
        const options = createOptions();
        options.queryText.value = draft;
        if (modelOnly) options.modelOverride.value = { modelId: 'selected-model', providerId: 1 };
        options.sessionHistory.value = [
            { id: 'question', role: 'user', content: 'Question', parts: [], timestamp: 1 },
            { id: 'answer', role: 'assistant', content: 'Answer', parts: [], timestamp: 2 },
        ];
        const searchBar = ref<SearchBarHandle>();
        const conversationPanel = ref<ConversationPanelHandle>();
        const settings = assembleSettingsWindow('main');
        const wrapper = mount(
            defineComponent({
                setup() {
                    options.controller = useSearchPageController({
                        searchBar,
                        quickSearchOpen: ref(false),
                        quickSearchPanel: ref(),
                        conversationPanel,
                    });
                    useSearchKeyboard(options);
                    return () =>
                        h('main', [
                            h(ConversationPanel, {
                                ref: conversationPanel,
                                messages: options.sessionHistory.value,
                                startDragging: async () => {},
                                isLoading: false,
                                error: null,
                                isPinned: false,
                                historyOpen: false,
                            }),
                            h(SearchBar, {
                                ref: searchBar,
                                queryText: options.queryText.value,
                                modelOverride: options.modelOverride.value,
                                'onUpdate:queryText': (value: string) => {
                                    options.queryText.value = value;
                                },
                                startDragging: async () => {},
                            }),
                        ]);
                },
            }),
            {
                attachTo: document.body,
                global: {
                    plugins: [createPinia()],
                    provide: {
                        [searchApiKey as symbol]: createTestSearchHost().api,
                        [settingsApiKey as symbol]: settings.api,
                    },
                    stubs: { ConversationToolbar: true, MessageItem: true },
                },
            }
        );
        onTestFinished(() => {
            wrapper.unmount();
            settings.dispose();
        });
        await flushPromises();
        if (modelOnly) {
            searchBar.value!.restoreInputHistorySnapshot({
                text: '',
                attachments: [],
                editorDoc: {
                    type: 'doc',
                    content: [
                        {
                            type: 'paragraph',
                            content: [
                                {
                                    type: 'modelTag',
                                    attrs: {
                                        modelId: 'selected-model',
                                        modelName: 'Selected model',
                                        providerId: 1,
                                    },
                                },
                            ],
                        },
                    ],
                },
            });
            await flushPromises();
        }
        const scroller = wrapper.getComponent(MessageScroller);
        const viewport = scroller.get<HTMLElement>('section').element;
        Object.defineProperties(viewport, {
            scrollHeight: { configurable: true, value: 1_000 },
            clientHeight: { configurable: true, value: 400 },
        });
        const scrollTo = vi.fn((position?: ScrollToOptions | number, top?: number) => {
            viewport.scrollTop = typeof position === 'number' ? (top ?? 0) : (position?.top ?? 0);
        });
        viewport.scrollTo = scrollTo;
        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true }));
        viewport.scrollTop = 100;
        scroller.vm.recalculate();
        await flushPromises();
        const editor = wrapper.get<HTMLElement>('.ProseMirror').element;
        editor.focus();
        await flushPromises();
        scrollTo.mockClear();
        return { wrapper, options, searchBar, viewport, scrollTo, editor };
    }

    function pressLatest(target: EventTarget, key = 'ArrowDown', extra: KeyboardEventInit = {}) {
        const event = new KeyboardEvent('keydown', {
            key,
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
            ...extra,
        });
        target.dispatchEvent(event);
        return event;
    }

    it.each(
        ['ArrowDown', 'End'].flatMap((key) =>
            [false, true].map((modelOnly) => ({ key, modelOnly }))
        )
    )(
        'user given an empty focused composer with modelOnly=$modelOnly when pressing Ctrl $key then smoothly returns to the latest output without moving focus',
        async ({ key, modelOnly }) => {
            const { wrapper, options, editor, viewport, scrollTo } = await openConversation(
                '',
                modelOnly
            );
            try {
                expect(editor.dataset.composerEmpty).toBe(String(!modelOnly));
                expect(wrapper.find('button[aria-keyshortcuts="Control+ArrowDown"]').exists()).toBe(
                    true
                );
                const event = pressLatest(editor, key);
                await flushPromises();
                expect(event.defaultPrevented).toBe(true);
                expect(viewport.scrollTop).toBe(600);
                expect(scrollTo).toHaveBeenCalledWith({ top: 600, behavior: 'smooth' });
                expect(document.activeElement).toBe(editor);
                expect(options.handleSubmit).not.toHaveBeenCalled();
            } finally {
                wrapper.unmount();
            }
        }
    );

    it.each(['background', 'button', 'conversation'])(
        'user given focus on the %s when pressing Ctrl Down then returns to the latest output',
        async (focus) => {
            const { wrapper, editor, viewport, scrollTo } = await openConversation();
            try {
                let target: HTMLElement;
                if (focus === 'conversation') target = viewport;
                else if (focus === 'background') {
                    editor.blur();
                    target = document.body;
                } else {
                    target = document.createElement('button');
                    wrapper.element.append(target);
                }
                target.focus();
                pressLatest(target);
                expect(viewport.scrollTop).toBe(600);
                expect(scrollTo).toHaveBeenCalledWith({ top: 600, behavior: 'smooth' });
                expect(document.activeElement).toBe(target);
            } finally {
                wrapper.unmount();
            }
        }
    );

    it.each(['draft', 'input', 'textarea', 'true', 'plaintext-only', 'local-control'])(
        'user given a focused %s when pressing the latest shortcut then retains local editing',
        async (kind) => {
            const { wrapper, editor, viewport, searchBar } = await openConversation('Unsent draft');
            try {
                let target = editor;
                if (kind !== 'draft') {
                    target = document.createElement(
                        kind === 'input' || kind === 'textarea' ? kind : 'div'
                    );
                    if (kind === 'plaintext-only' || kind === 'true')
                        target.setAttribute('contenteditable', kind);
                    if (kind === 'local-control') target.dataset.localKeyboard = '';
                    wrapper.element.append(target);
                }
                for (const key of ['ArrowDown', 'End'])
                    expect(pressLatest(target, key).defaultPrevented).toBe(false);
                expect(viewport.scrollTop).toBe(100);
                expect(searchBar.value?.captureInputHistorySnapshot().text).toBe('Unsent draft');
            } finally {
                wrapper.unmount();
            }
        }
    );

    it.each([
        'model',
        'history',
        'preview',
        'approval',
        'composition',
        'handled',
        'shift',
        'repeat',
    ])(
        'user given %s owns the interaction when pressing Ctrl Down then keeps the reading position',
        async (owner) => {
            const { wrapper, options, editor, viewport } = await openConversation();
            try {
                if (owner === 'model') options.modelDropdownState.value.isOpen = true;
                if (owner === 'history') options.sessionHistoryOverlayOpen.value = true;
                if (owner === 'preview') options.imagePreviewOpen = ref(true);
                if (owner === 'approval')
                    options.pendingToolApproval.value = {
                        callId: 'approval',
                        keyboardApproveAt: 0,
                    } as PendingToolApproval;
                if (owner === 'composition')
                    editor.dispatchEvent(
                        new CompositionEvent('compositionstart', { bubbles: true })
                    );
                if (owner === 'handled') {
                    const event = new KeyboardEvent('keydown', {
                        key: 'ArrowDown',
                        ctrlKey: true,
                        bubbles: true,
                        cancelable: true,
                    });
                    event.preventDefault();
                    editor.dispatchEvent(event);
                } else
                    pressLatest(editor, 'ArrowDown', {
                        shiftKey: owner === 'shift',
                        repeat: owner === 'repeat',
                    });
                expect(viewport.scrollTop).toBe(100);
                expect(document.activeElement).toBe(editor);
            } finally {
                wrapper.unmount();
            }
        }
    );
});

describe('useSearchKeyboard outside-click handling', () => {
    it('user presses Enter on a focused control then keeps its native activation instead of submitting the draft', async () => {
        const options = createOptions();
        options.queryText.value = 'Keep this draft';
        const mounted = await mountComposable(() => useSearchKeyboard(options));
        const button = document.createElement('button');
        document.body.appendChild(button);

        try {
            button.focus();
            const event = new KeyboardEvent('keydown', {
                key: 'Enter',
                bubbles: true,
                cancelable: true,
            });
            button.dispatchEvent(event);

            expect(event.defaultPrevented).toBe(false);
            expect(options.handleSubmit).not.toHaveBeenCalled();
            expect(document.activeElement).toBe(button);
        } finally {
            mounted.unmount();
        }
    });

    it('user given an open image preview when pressing Escape and Enter then leaves search and draft untouched', async () => {
        const options = { ...createOptions(), imagePreviewOpen: ref(true) };
        const mounted = await mountComposable(() => useSearchKeyboard(options));
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        await flushPromises();
        expect(options.hideSearchWindow).not.toHaveBeenCalled();
        expect(options.handleSubmit).not.toHaveBeenCalled();
        mounted.unmount();
    });
    afterEach(() => {
        document.body.innerHTML = '';
    });

    it('dismisses and consumes a document-capture mousedown outside the model overlay', async () => {
        const options = createOptions({ modelDropdownOpen: true });
        const mounted = await mountComposable(() => useSearchKeyboard(options));
        const outsideTarget = document.createElement('button');
        const targetMouseDown = vi.fn();
        outsideTarget.addEventListener('mousedown', targetMouseDown);
        document.body.appendChild(outsideTarget);

        const event = new MouseEvent('mousedown', {
            bubbles: true,
            cancelable: true,
        });
        const preventDefault = vi.spyOn(event, 'preventDefault');
        const stopPropagation = vi.spyOn(event, 'stopPropagation');

        outsideTarget.dispatchEvent(event);

        expect(options.hideAllOverlays).toHaveBeenCalledTimes(1);
        expect(preventDefault).toHaveBeenCalledTimes(1);
        expect(stopPropagation).toHaveBeenCalledTimes(1);
        expect(event.defaultPrevented).toBe(true);
        expect(targetMouseDown).not.toHaveBeenCalled();

        mounted.unmount();
    });

    it('dismisses session history while allowing the initiating mousedown to continue', async () => {
        const options = createOptions({ sessionHistoryOpen: true });
        const mounted = await mountComposable(() => useSearchKeyboard(options));
        const outsideTarget = document.createElement('button');
        const targetMouseDown = vi.fn();
        outsideTarget.addEventListener('mousedown', targetMouseDown);
        document.body.appendChild(outsideTarget);

        const event = new MouseEvent('mousedown', {
            bubbles: true,
            cancelable: true,
        });
        const preventDefault = vi.spyOn(event, 'preventDefault');
        const stopPropagation = vi.spyOn(event, 'stopPropagation');

        outsideTarget.dispatchEvent(event);

        expect(options.hideAllOverlays).toHaveBeenCalledTimes(1);
        expect(preventDefault).not.toHaveBeenCalled();
        expect(stopPropagation).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(false);
        expect(targetMouseDown).toHaveBeenCalledTimes(1);

        mounted.unmount();
    });

    it.each([
        [
            'the logo drag surface',
            () => {
                const element = document.createElement('div');
                element.className = 'logo-container';
                return element;
            },
        ],
        [
            'the history trigger',
            () => {
                const element = document.createElement('button');
                element.dataset.historyTrigger = 'true';
                return element;
            },
        ],
        [
            'content inside the overlay host',
            () => {
                const host = document.createElement('div');
                host.dataset.searchOverlayHost = 'true';
                const element = document.createElement('button');
                host.appendChild(element);
                document.body.appendChild(host);
                return element;
            },
        ],
    ])('exempts mousedown on %s from global overlay dismissal', async (_label, createTarget) => {
        const options = createOptions({ modelDropdownOpen: true, sessionHistoryOpen: true });
        const mounted = await mountComposable(() => useSearchKeyboard(options));
        const target = createTarget();
        if (!target.isConnected) {
            document.body.appendChild(target);
        }
        const targetMouseDown = vi.fn();
        target.addEventListener('mousedown', targetMouseDown);

        const event = new MouseEvent('mousedown', {
            bubbles: true,
            cancelable: true,
        });
        target.dispatchEvent(event);

        expect(options.hideAllOverlays).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(false);
        expect(targetMouseDown).toHaveBeenCalledTimes(1);

        mounted.unmount();
    });
});

describe('double Backspace with a pending request', () => {
    afterEach(() => {
        document.body.innerHTML = '';
    });

    function dispatchBackspace() {
        const event = new KeyboardEvent('keydown', {
            key: 'Backspace',
            bubbles: true,
            cancelable: true,
        });
        window.dispatchEvent(event);
        return event;
    }

    it('user deleting ordinary draft text does not remove a queued message', async () => {
        const options = createOptions();
        options.pendingRequest.value = { query: 'running', attachments: [] };
        options.queryText.value = 'still typing';
        options.controller.hasInputContent = () => true;
        const mounted = await mountComposable(() => useSearchKeyboard(options));

        try {
            const first = dispatchBackspace();
            const second = dispatchBackspace();

            expect(first.defaultPrevented).toBe(false);
            expect(second.defaultPrevented).toBe(false);
            expect(options.cancelLatestPendingMessage).not.toHaveBeenCalled();
            expect(options.cancelPendingRequest).not.toHaveBeenCalled();
        } finally {
            mounted.unmount();
        }
    });

    it('user double-pressing Backspace in an empty composer cancels the pending message', async () => {
        const options = createOptions();
        options.pendingRequest.value = { query: 'running', attachments: [] };
        options.queryText.value = '';
        options.controller.hasInputContent = () => false;
        const mounted = await mountComposable(() => useSearchKeyboard(options));

        try {
            dispatchBackspace();
            const second = dispatchBackspace();

            expect(second.defaultPrevented).toBe(true);
            expect(options.cancelLatestPendingMessage).toHaveBeenCalledTimes(1);
        } finally {
            mounted.unmount();
        }
    });
});

describe('useSearchKeyboard inline overlay inputs', () => {
    afterEach(() => {
        document.body.innerHTML = '';
    });

    it.each(
        (['input', 'button'] as const).flatMap((tag) =>
            ['ArrowUp', 'ArrowDown', 'Enter', 'Tab', 'Backspace'].map((key) => ({ tag, key }))
        )
    )(
        'user given a focused $tag inside the model picker when pressing $key then the picker receives the original key without affecting the conversation',
        async ({ tag, key }) => {
            const options = createOptions({ modelDropdownOpen: true });
            options.queryText.value = 'Keep this draft';
            options.sessionHistory.value = [
                { id: 'prior', role: 'user', content: 'prior', parts: [], timestamp: 1 },
            ];
            options.forwardOverlayKeydown = vi.fn();
            const mounted = await mountComposable(() => useSearchKeyboard(options));
            const host = document.createElement('div');
            host.dataset.searchOverlayHost = 'true';
            const picker = document.createElement('div');
            picker.dataset.modelDropdownPopover = 'true';
            const control = document.createElement(tag);
            picker.appendChild(control);
            host.appendChild(picker);
            document.body.appendChild(host);
            control.focus();
            const received = vi.fn();
            picker.addEventListener('keydown', received);

            try {
                const event = new KeyboardEvent('keydown', {
                    key,
                    bubbles: true,
                    cancelable: true,
                });
                control.dispatchEvent(event);

                expect(received).toHaveBeenCalledWith(event);
                expect(event.defaultPrevented).toBe(false);
                expect(document.activeElement).toBe(control);
                expect(options.forwardOverlayKeydown).not.toHaveBeenCalled();
                expect(options.handleSubmit).not.toHaveBeenCalled();
                expect(options.controller.focusConversation).not.toHaveBeenCalled();
                expect(options.navigateInputHistory).not.toHaveBeenCalled();
                expect(options.closeModelDropdown).not.toHaveBeenCalled();
                expect(options.queryText.value).toBe('Keep this draft');
            } finally {
                mounted.unmount();
            }
        }
    );

    function dispatchOverlayKeydown(key: string, modifiers: KeyboardEventInit = {}) {
        const host = document.createElement('div');
        host.dataset.searchOverlayHost = 'true';
        const input = document.createElement('input');
        host.appendChild(input);
        document.body.appendChild(host);
        input.focus();

        const event = new KeyboardEvent('keydown', {
            key,
            bubbles: true,
            cancelable: true,
            ...modifiers,
        });
        input.dispatchEvent(event);
        return event;
    }

    it.each(['model', 'session'] as const)(
        'user given the %s filter focused when pressing Enter then confirms its highlighted item without submitting the draft',
        async (picker) => {
            const options = createOptions({
                modelDropdownOpen: picker === 'model',
                sessionHistoryOpen: picker === 'session',
            });
            options.queryText.value = 'Keep this draft';
            const forwarded: string[] = [];
            options.forwardOverlayKeydown = (key) => forwarded.push(key);
            const mounted = await mountComposable(() => useSearchKeyboard(options));
            try {
                const event = dispatchOverlayKeydown('Enter');
                expect(forwarded).toEqual(['Enter']);
                expect(event.defaultPrevented).toBe(true);
                expect(options.handleSubmit).not.toHaveBeenCalled();
                expect(options.queryText.value).toBe('Keep this draft');
            } finally {
                mounted.unmount();
            }
        }
    );

    it.each([
        { isComposing: true },
        { keyCode: 229 },
        { repeat: true },
        { shiftKey: true },
        { ctrlKey: true },
    ])(
        'user given a focused picker when Enter carries %j then does not confirm a selection',
        async (modifiers) => {
            const options = createOptions({ modelDropdownOpen: true });
            const forwarded: string[] = [];
            options.forwardOverlayKeydown = (key) => forwarded.push(key);
            const mounted = await mountComposable(() => useSearchKeyboard(options));
            try {
                dispatchOverlayKeydown('Enter', modifiers);
                expect(forwarded).toEqual([]);
                expect(options.handleSubmit).not.toHaveBeenCalled();
            } finally {
                mounted.unmount();
            }
        }
    );

    it.each(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Tab', 'Escape'])(
        'user given an @ picker in a conversation when pressing %s then the editor owns the completion key',
        async (key) => {
            const options = createOptions();
            options.queryText.value = 'Please read @file';
            options.controller.isFileAutocompleteOpen = () => true;
            options.isQuickSearchOpen = computed(() => true);
            options.controller.isQuickSearchItemHighlighted = () => true;
            options.sessionHistory.value = [
                { id: 'prior', role: 'user', content: 'prior', parts: [], timestamp: 1 },
            ];
            const mounted = await mountComposable(() => useSearchKeyboard(options));
            try {
                const event = new KeyboardEvent('keydown', {
                    key,
                    bubbles: true,
                    cancelable: true,
                });
                window.dispatchEvent(event);
                expect(event.defaultPrevented).toBe(false);
                expect(options.handleSubmit).not.toHaveBeenCalled();
                expect(options.controller.openHighlightedQuickSearchItem).not.toHaveBeenCalled();
                expect(options.controller.focusConversation).not.toHaveBeenCalled();
                expect(options.navigateInputHistory).not.toHaveBeenCalled();
                expect(options.queryText.value).toBe('Please read @file');
            } finally {
                mounted.unmount();
            }
        }
    );

    it.each([
        { key: 'ArrowLeft' },
        { key: 'PageDown' },
        { key: 'Backspace', ctrlKey: true },
        { key: 'Enter', shiftKey: true },
        { key: 'ArrowDown', ctrlKey: true, shiftKey: true },
    ])(
        'user edits an overlay filter with $key without operating the underlying search',
        async (input) => {
            const options = createOptions({ modelDropdownOpen: true });
            options.isQuickSearchOpen = computed(() => true);
            options.controller.isQuickSearchItemHighlighted = () => true;
            options.queryText.value = 'underlying draft';
            const mounted = await mountComposable(() => useSearchKeyboard(options));
            const event = dispatchOverlayKeydown(input.key, input);
            expect(event.defaultPrevented).toBe(false);
            expect(options.clearAll).not.toHaveBeenCalled();
            expect(options.controller.moveQuickSearchSelection).not.toHaveBeenCalled();
            expect(options.controller.goToNextPageQuickSearch).not.toHaveBeenCalled();
            expect(options.controller.openHighlightedQuickSearchItem).not.toHaveBeenCalled();
            mounted.unmount();
        }
    );

    it.each([
        { shortcut: 'Mod+Shift+,', key: '<', code: 'Comma', ctrlKey: true, shiftKey: true },
        { shortcut: 'F11', key: 'BrightnessUp', code: 'F11' },
    ])('user invokes a captured $shortcut binding using its physical key code', async (input) => {
        const options = createOptions();
        options.searchKeybindings = ref({
            ...createDefaultSearchKeybindings(),
            'search.window.pin': input.shortcut,
            'search.window.keepVisibleOnBlur': null,
            'search.window.maximize': null,
        });
        options.handleSearchKeybindingAction = vi.fn();
        const mounted = await mountComposable(() => useSearchKeyboard(options));
        window.dispatchEvent(
            new KeyboardEvent('keydown', { ...input, bubbles: true, cancelable: true })
        );
        expect(options.handleSearchKeybindingAction).toHaveBeenCalledWith('search.window.pin');
        mounted.unmount();
    });

    it.each([
        { key: 'Enter', shiftKey: true },
        { key: 'ArrowLeft', ctrlKey: true },
        { key: 'ArrowDown', ctrlKey: true, shiftKey: true },
    ])(
        'user keeps editing with modified $key while a search result is highlighted',
        async (input) => {
            const options = createOptions();
            options.isQuickSearchOpen = computed(() => true);
            options.controller.isQuickSearchItemHighlighted = () => true;
            options.queryText.value = 'draft';
            const mounted = await mountComposable(() => useSearchKeyboard(options));
            const event = new KeyboardEvent('keydown', {
                ...input,
                bubbles: true,
                cancelable: true,
            });
            window.dispatchEvent(event);
            expect(event.defaultPrevented).toBe(false);
            expect(options.handleSubmit).not.toHaveBeenCalled();
            expect(options.controller.moveQuickSearchSelection).not.toHaveBeenCalled();
            expect(options.controller.openHighlightedQuickSearchItem).not.toHaveBeenCalled();
            mounted.unmount();
        }
    );

    it('keeps the model dropdown open when Backspace edits its filter input', async () => {
        const options = createOptions({ modelDropdownOpen: true });
        const mounted = await mountComposable(() => useSearchKeyboard(options));

        const event = dispatchOverlayKeydown('Backspace');

        expect(options.closeModelDropdown).not.toHaveBeenCalled();
        expect(options.modelDropdownState.value.isOpen).toBe(true);
        expect(event.defaultPrevented).toBe(false);

        mounted.unmount();
    });

    it('preserves the draft model selection when Backspace edits history filter input', async () => {
        const options = createOptions({ sessionHistoryOpen: true });
        options.modelOverride.value = { modelId: 'gpt-5', providerId: 2 };
        const mounted = await mountComposable(() => useSearchKeyboard(options));

        const event = dispatchOverlayKeydown('Backspace');

        expect(options.modelOverride.value).toEqual({ modelId: 'gpt-5', providerId: 2 });
        expect(options.closeModelDropdown).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(false);

        mounted.unmount();
    });

    it('does not move focus to the conversation when Tab is pressed in an overlay filter', async () => {
        const options = createOptions({ modelDropdownOpen: true });
        options.sessionHistory.value = [
            {
                id: 'history-1',
                role: 'user',
                content: 'history',
                parts: [],
                timestamp: 1,
            },
        ];
        const mounted = await mountComposable(() => useSearchKeyboard(options));

        const event = dispatchOverlayKeydown('Tab');

        expect(options.controller.focusConversation).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(false);

        mounted.unmount();
    });
});

describe('given a skill picker owns the editor result slot', () => {
    afterEach(() => {
        document.body.innerHTML = '';
    });

    it.each(
        ['$', '/'].flatMap((prefix) =>
            ['Tab', 'Enter'].flatMap((key) =>
                [true, false].map((matched) => ({ prefix, key, matched }))
            )
        )
    )(
        'user given a $prefix completion with matched=$matched when pressing $key through the page then keeps the action in the editor',
        async ({ prefix, key, matched }) => {
            const rangeDescriptors = ['getClientRects', 'getBoundingClientRect'].map((name) => ({
                name,
                descriptor: Object.getOwnPropertyDescriptor(Range.prototype, name),
            }));
            // JSDOM has no layout; ProseMirror still measures the browser selection.
            Object.defineProperties(Range.prototype, {
                getClientRects: { configurable: true, value: () => [] },
                getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
            });
            installSkillCommands();
            mockTauriCommand('database_query', {
                rows: [],
                rowsAffected: 0,
                lastInsertId: null,
            });
            const options = createOptions();
            options.sessionHistory.value = [
                { id: 'prior', role: 'user', content: 'prior', parts: [], timestamp: 1 },
            ];
            const searchBar = ref<SearchBarHandle>();
            const component = defineComponent({
                setup() {
                    options.controller = useSearchPageController({
                        searchBar,
                        quickSearchOpen: ref(false),
                        quickSearchPanel: ref(),
                        conversationPanel: ref(),
                    });
                    useSearchKeyboard(options);
                    return () =>
                        h(SearchBar, {
                            ref: searchBar,
                            queryText: options.queryText.value,
                            'onUpdate:queryText': (value: string) => {
                                options.queryText.value = value;
                            },
                            startDragging: async () => {},
                        });
                },
            });
            const wrapper = mount(component, {
                attachTo: document.body,
                global: {
                    plugins: [createPinia()],
                    provide: { [searchApiKey as symbol]: createTestSearchHost().api },
                },
            });
            const focusConversation = vi.spyOn(options.controller, 'focusConversation');
            const openFile = vi.spyOn(options.controller, 'openHighlightedQuickSearchItem');
            try {
                await flushPromises();
                const editor = wrapper.get<HTMLElement>('.ProseMirror');
                editor.element.focus();
                await flushPromises();
                const draft = `${prefix}${matched ? 'sum' : 'zz-missing-skill'}`;
                searchBar.value!.insertTextAtCursor(draft);
                await flushPromises();
                expect(editor.attributes('aria-expanded')).toBe(String(matched));
                expect(wrapper.find('[data-inline-completion]').exists()).toBe(matched);

                const event = new KeyboardEvent('keydown', {
                    key,
                    bubbles: true,
                    cancelable: true,
                });
                editor.element.dispatchEvent(event);
                await flushPromises();

                expect(options.handleSubmit).not.toHaveBeenCalled();
                expect(focusConversation).not.toHaveBeenCalled();
                expect(openFile).not.toHaveBeenCalled();
                expect(options.navigateInputHistory).not.toHaveBeenCalled();
                expect(event.defaultPrevented).toBe(true);
                expect(document.activeElement).toBe(editor.element);
                if (matched) {
                    expect(wrapper.get('[data-skill-tag]').text()).toBe('summary');
                    expect(searchBar.value!.captureInputHistorySnapshot().skills).toEqual([
                        { name: 'summary', path: skillFile().path },
                    ]);
                } else {
                    expect(wrapper.find('[data-skill-tag]').exists()).toBe(false);
                    expect(searchBar.value!.captureInputHistorySnapshot().text).toBe(draft);
                }
            } finally {
                await new Promise(requestAnimationFrame);
                wrapper.unmount();
                for (const { name, descriptor } of rangeDescriptors) {
                    if (descriptor) Object.defineProperty(Range.prototype, name, descriptor);
                    else Reflect.deleteProperty(Range.prototype, name);
                }
            }
        }
    );

    it.each(['ArrowUp', 'ArrowDown', 'Enter', 'Tab', 'Escape'])(
        'user can use %s in the skill picker without operating the conversation or file results',
        async (key) => {
            const options = createOptions();
            options.queryText.value = '/review';
            options.sessionHistory.value = [
                {
                    id: 'previous',
                    role: 'user',
                    content: 'previous prompt',
                    parts: [],
                    timestamp: 1,
                },
            ];
            options.controller.isSkillAutocompleteOpen = () => true;
            options.controller.isSkillAutocompleteActive = () => true;
            const mounted = await mountComposable(() => useSearchKeyboard(options));
            const editor = document.createElement('div');
            editor.contentEditable = 'true';
            document.body.appendChild(editor);
            let receivedByPicker = false;
            editor.addEventListener('keydown', () => {
                receivedByPicker = true;
            });

            try {
                const event = new KeyboardEvent('keydown', {
                    key,
                    bubbles: true,
                    cancelable: true,
                });
                editor.dispatchEvent(event);

                expect(receivedByPicker).toBe(true);
                expect(event.defaultPrevented).toBe(false);
                expect(options.queryText.value).toBe('/review');
                expect(options.handleSubmit).not.toHaveBeenCalled();
                expect(options.navigateInputHistory).not.toHaveBeenCalled();
                expect(options.controller.focusConversation).not.toHaveBeenCalled();
                expect(options.hideSearchWindow).not.toHaveBeenCalled();
            } finally {
                mounted.unmount();
            }
        }
    );
});

describe('Escape confirms a running request', () => {
    afterEach(() => {
        vi.useRealTimers();
        document.body.innerHTML = '';
    });

    function dispatchKey(key: string, modifiers: KeyboardEventInit = {}) {
        const event = new KeyboardEvent('keydown', {
            key,
            bubbles: true,
            cancelable: true,
            ...modifiers,
        });
        window.dispatchEvent(event);
        return event;
    }

    it('user can stop a running request just before the two-second confirmation expires', async () => {
        vi.useFakeTimers();
        const options = createOptions();
        options.isLoading.value = true;
        const mounted = await mountComposable(() => useSearchKeyboard(options));

        try {
            dispatchKey('Escape');
            await flushPromises();
            expect(options.cancelRequest).not.toHaveBeenCalled();

            await vi.advanceTimersByTimeAsync(1_999);
            expect(mounted.result.requestStopConfirmationActive.value).toBe(true);
            dispatchKey('Escape');
            await flushPromises();
            expect(options.cancelRequest).toHaveBeenCalledTimes(1);
        } finally {
            mounted.unmount();
        }
    });

    it('user sees the normal placeholder at two seconds and needs a fresh pair of presses to stop', async () => {
        vi.useFakeTimers();
        const options = createOptions();
        options.isLoading.value = true;
        const mounted = await mountComposable(() => useSearchKeyboard(options));

        try {
            dispatchKey('Escape');
            await flushPromises();
            await vi.advanceTimersByTimeAsync(2_000);
            expect(mounted.result.requestStopConfirmationActive.value).toBe(false);

            dispatchKey('Escape');
            await flushPromises();
            expect(options.cancelRequest).not.toHaveBeenCalled();
            expect(mounted.result.requestStopConfirmationActive.value).toBe(true);
            dispatchKey('Escape');
            await flushPromises();
            expect(options.cancelRequest).toHaveBeenCalledTimes(1);
        } finally {
            mounted.unmount();
        }
    });

    it('user keeps Ctrl+. as the direct stop shortcut', async () => {
        const options = createOptions();
        options.isLoading.value = true;
        const mounted = await mountComposable(() => useSearchKeyboard(options));

        try {
            dispatchKey('.', { ctrlKey: true });
            await flushPromises();
            expect(options.cancelRequest).toHaveBeenCalledTimes(1);
        } finally {
            mounted.unmount();
        }
    });
});

describe('given the main window is open for reading and composing', () => {
    afterEach(() => {
        document.body.innerHTML = '';
    });

    async function openSurface() {
        const options = createOptions();
        const surface = document.createElement('div');
        surface.dataset.searchInputSurface = '';
        const reading = document.createElement('div');
        reading.tabIndex = -1;
        const composer = document.createElement('textarea');
        composer.value = 'existing draft';
        surface.append(reading, composer);
        document.body.append(surface);
        options.controller.focusSearchInput = async () => composer.focus({ preventScroll: true });
        const mounted = await mountComposable(() => useSearchKeyboard(options));
        reading.focus();
        return { options, surface, reading, composer, ...mounted };
    }

    it.each([{ key: 'a' }, { key: 'Dead' }, { key: 'Process', keyCode: 229 }])(
        'user starts typing $key while reading and keeps focus and the draft unchanged',
        async (key) => {
            const { reading, composer, unmount } = await openSurface();
            try {
                const event = new KeyboardEvent('keydown', {
                    ...key,
                    bubbles: true,
                    cancelable: true,
                });
                reading.dispatchEvent(event);
                expect(document.activeElement).toBe(reading);
                expect(event.defaultPrevented).toBe(false);
                expect(composer.value).toBe('existing draft');
            } finally {
                unmount();
            }
        }
    );

    it('user clicks conversation whitespace and can type immediately without waiting for a frame', async () => {
        const { reading, composer, unmount } = await openSurface();
        try {
            reading.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
            reading.focus();
            reading.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
            reading.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
            expect(document.activeElement).toBe(composer);
        } finally {
            unmount();
        }
    });

    it('user clicks nested layout whitespace and gets composer focus before starting to type', async () => {
        const { reading, composer, unmount } = await openSurface();
        const layout = document.createElement('div');
        reading.append(layout);
        try {
            layout.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
            reading.focus();
            layout.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
            layout.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
            expect(document.activeElement).toBe(composer);
        } finally {
            unmount();
        }
    });

    it('user leaves the composer for reading and keeps focus outside it after reading focus clears', async () => {
        const { reading, composer, unmount } = await openSurface();
        try {
            composer.focus();
            reading.focus();
            await flushPromises();
            expect(document.activeElement).toBe(reading);
            reading.blur();
            await flushPromises();
            expect(document.activeElement).toBe(document.body);
            expect(composer.value).toBe('existing draft');
        } finally {
            unmount();
        }
    });

    it('user drags from whitespace and retains the reading focus', async () => {
        const { reading, unmount } = await openSurface();
        try {
            reading.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
            reading.focus();
            reading.dispatchEvent(
                new MouseEvent('mousemove', { bubbles: true, buttons: 1, clientX: 20 })
            );
            reading.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
            reading.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
            expect(document.activeElement).toBe(reading);
        } finally {
            unmount();
        }
    });

    it.each(['input', 'button', 'select'])(
        'user types in a focused %s and keeps its own keyboard interaction',
        async (tag) => {
            const { surface, composer, unmount } = await openSurface();
            try {
                const target = document.createElement(tag);
                surface.append(target);
                target.focus();
                target.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
                expect(document.activeElement).toBe(target);
                expect(composer.value).toBe('existing draft');
            } finally {
                unmount();
            }
        }
    );

    it('user begins composing and an unflagged confirmation key cannot submit the draft', async () => {
        const { options, composer, unmount } = await openSurface();
        try {
            options.queryText.value = 'existing draft';
            composer.focus();
            composer.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
            const event = new KeyboardEvent('keydown', {
                key: 'Enter',
                bubbles: true,
                cancelable: true,
            });
            composer.dispatchEvent(event);
            expect(event.defaultPrevented).toBe(false);
            expect(options.handleSubmit).not.toHaveBeenCalled();
            expect(document.activeElement).toBe(composer);
        } finally {
            unmount();
        }
    });

    it('user types while an image preview is open and keeps focus outside the composer', async () => {
        const { options, reading, unmount } = await openSurface();
        try {
            options.imagePreviewOpen = ref(true);
            reading.focus();
            reading.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
            reading.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
            reading.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
            reading.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
            expect(document.activeElement).toBe(reading);
        } finally {
            unmount();
        }
    });
});
