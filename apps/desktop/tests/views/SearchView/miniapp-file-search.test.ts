import { closeTestDatabases } from '@tests/database/sqliteHarness';
import { createTestSearchHost } from '@tests/utils/searchHost';
import { createSettingsWindowFixture } from '@tests/utils/settingsWindow';
import { installSkillCommands } from '@tests/utils/skills';
import { mockTauriCommand } from '@tests/utils/tauri';
import { EditorContent } from '@tiptap/vue-3';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it } from 'vitest';
import { computed, defineComponent, h, ref } from 'vue';

import { type SearchInputKind } from '@/app/api/search/queries';
import { searchApiKey } from '@/app/api/search/queries';
import type { SessionMessage } from '@/modules/agent/contracts/history';
import QuickSearchPanel from '@/views/SearchView/components/QuickSearchPanel/index.vue';
import SearchBar from '@/views/SearchView/components/SearchBar/index.vue';
import { useQuickSearchCoordinator } from '@/views/SearchView/composables/searchInteraction';
import { useSearchPageController } from '@/views/SearchView/composables/useSearchPage';
import type {
    QuickSearchHandle,
    SearchBarHandle,
    SearchCursorContext,
} from '@/views/SearchView/types';

let preferences: ReturnType<typeof createSettingsWindowFixture>;
afterEach(() => {
    preferences?.dispose();
    closeTestDatabases();
});

it('user given an attachment draft when selecting only one file tag then sees the compatible extension in the mounted launcher', async () => {
    preferences = createSettingsWindowFixture();
    await preferences.initialize();
    installSkillCommands();
    mockTauriCommand('database_query', { rows: [], rowsAffected: 0, lastInsertId: null });
    const search = createTestSearchHost();
    const registration = search.registerProvider({
        id: 'selected-file-extension',
        intents: ['launcher'],
        async search(request) {
            return {
                items:
                    request.query === 'files229' &&
                    request.inputKinds?.length === 1 &&
                    request.inputKinds[0] === 'file'
                        ? [
                              {
                                  id: 'selected',
                                  kind: 'miniapp',
                                  group: 'miniapp',
                                  label: 'Selected files 229',
                              },
                          ]
                        : [],
            };
        },
    });
    const Host = defineComponent({
        setup() {
            const queryText = ref('files229');
            const attachments = ref([
                {
                    id: 'private',
                    name: 'private.txt',
                    type: 'file' as const,
                    path: 'C:/private.txt',
                    originPath: 'C:/private.txt',
                },
                {
                    id: 'selected',
                    name: 'report.txt',
                    type: 'file' as const,
                    path: 'C:/report.txt',
                    originPath: 'C:/report.txt',
                },
            ]);
            const searchBar = ref<SearchBarHandle>();
            const quickSearchPanel = ref<QuickSearchHandle>();
            const quickSearchOpen = ref(false);
            const selectedInputKinds = ref<SearchInputKind[]>([]);
            const selectedInputVersion = ref(0);
            const cursorContext = ref<SearchCursorContext>({
                isMultiLine: false,
                cursorAtStart: false,
                cursorAtTextStart: false,
                cursorAtEnd: true,
            });
            const controller = useSearchPageController({
                searchBar,
                quickSearchPanel,
                quickSearchOpen,
                conversationPanel: ref(),
            });
            const coordinator = useQuickSearchCoordinator({
                queryText,
                attachments,
                selectedInputKinds,
                cursorContext,
                controller,
                quickSearchOpen,
                sessionHistory: ref<SessionMessage[]>([]),
                modelOverride: ref({ modelId: null, providerId: null }),
                modelDropdownState: ref({ isOpen: false }),
                activeOverlay: ref('none'),
            });
            const eligible = computed(() => coordinator.shouldShowQuickSearch(queryText.value));
            return () =>
                h(
                    SearchBar,
                    {
                        ref: searchBar,
                        queryText: queryText.value,
                        attachments: attachments.value,
                        startDragging: async () => {},
                        'onUpdate:queryText': (value) => {
                            queryText.value = value;
                        },
                        onCursorContextChange: (value) => {
                            cursorContext.value = value;
                        },
                        onActivationInputChange: (kinds, version) => {
                            selectedInputKinds.value = kinds;
                            selectedInputVersion.value = version;
                        },
                    },
                    {
                        results: () =>
                            h(QuickSearchPanel, {
                                ref: quickSearchPanel,
                                open: quickSearchOpen.value,
                                enabled: eligible.value,
                                searchQuery: queryText.value,
                                inputKinds: selectedInputKinds.value,
                                selectionVersion: selectedInputVersion.value,
                                'onUpdate:open': (value) => {
                                    quickSearchOpen.value = value;
                                },
                            }),
                    }
                );
        },
    });
    const wrapper = mount(Host, {
        global: {
            plugins: [preferences.pinia],
            provide: {
                ...preferences.viewOptions.global.provide,
                [searchApiKey as symbol]: search.api,
            },
        },
    });
    try {
        await flushPromises();
        const editor = wrapper.getComponent(EditorContent).props('editor')!;
        let selectedPosition = 0;
        editor.state.doc.descendants((node, position) => {
            if (node.attrs.attachmentId === 'selected') selectedPosition = position;
        });
        editor.commands.setNodeSelection(selectedPosition);
        expect(wrapper.getComponent(SearchBar).vm.captureSearchActivationInput()).toEqual({
            files: [{ id: 'selected', name: 'report.txt', kind: 'file' }],
        });
        await expect
            .poll(() => wrapper.find('[data-slot="result-item-label"]').text())
            .toBe('Selected files 229');
    } finally {
        wrapper.unmount();
        registration.dispose();
    }
});
