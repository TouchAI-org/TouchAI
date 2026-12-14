import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { computed, ref } from 'vue';

import ContextMenu from '@/components/ContextMenu.vue';
import { setLocale } from '@/i18n';
import ModelDropdownPopup from '@/views/SearchView/components/ModelDropdownPopup/index.vue';
import SessionHistoryPopover from '@/views/SearchView/components/SessionHistoryPopover/index.vue';
import type { ModelDropdownData, SessionHistoryData } from '@/views/SearchView/types';

import { previewModelItems } from './search-view/modelCatalog';
import { providePreviewCapabilities } from './search-view/previewDeps';

export default { title: 'Views/Scroll list hints' } satisfies Meta;

export const Menu: StoryObj = {
    render: () => ({
        components: { ContextMenu },
        setup() {
            return {
                items: Array.from({ length: 24 }, (_, index) => ({
                    key: String(index),
                    label: `Action ${index + 1}`,
                })),
                selection: ref(''),
            };
        },
        template:
            '<ContextMenu :x="24" :y="24" :items="items" menu-id="scrolling-context-menu" @select="selection = $event" /><output data-testid="menu-selection">{{ selection }}</output>',
    }),
};

export const Pickers: StoryObj = {
    render: () => ({
        components: { ModelDropdownPopup, SessionHistoryPopover },
        setup() {
            providePreviewCapabilities();
            setLocale('en-US');
            const modelQuery = ref('');
            const sessionQuery = ref('');
            const models = Array.from({ length: 24 }, (_, index) => ({
                ...previewModelItems[0]!,
                id: index + 1,
                modelId: `claude-test-${index + 1}`,
                name: `Claude Test ${index + 1}`,
            }));
            const sessions: SessionHistoryData['sessions'] = Array.from(
                { length: 24 },
                (_, index) => ({
                    id: index + 1,
                    session_id: `session-${index + 1}`,
                    title: `Notes ${index + 1}`,
                    created_at: '2026-12-11T08:00:00Z',
                    updated_at: '2026-12-11T09:00:00Z',
                    last_message_at: '2026-12-11T09:00:00Z',
                    last_message_preview: 'Settings review',
                    model: '',
                    provider_id: null,
                    permission_mode: null,
                    speed_mode: 'standard',
                    message_count: 1,
                    status_badge_dismissed_turn_id: null,
                    pending_terminal_status: null,
                    pinned_at: null,
                    archived_at: null,
                    displayStatus: null,
                })
            );
            const modelData = computed<ModelDropdownData>(() => ({
                permissionMode: 'ask',
                speedMode: 'standard',
                activeModelId: models[0]!.modelId,
                activeProviderId: models[0]!.providerId,
                selectedModelId: models[0]!.modelId,
                selectedProviderId: models[0]!.providerId,
                searchQuery: modelQuery.value,
                toggleShortcut: null,
                models: models.filter((model) =>
                    model.name.toLowerCase().includes(modelQuery.value.toLowerCase())
                ),
            }));
            const historyData = computed<SessionHistoryData>(() => ({
                activeSessionId: 1,
                searchQuery: sessionQuery.value,
                isLoading: false,
                toggleShortcut: null,
                sessions: sessions.filter((session) =>
                    session.title!.toLowerCase().includes(sessionQuery.value.toLowerCase())
                ),
            }));
            return { modelData, historyData, modelQuery, sessionQuery };
        },
        template: `<div class="flex flex-wrap items-start gap-6 bg-canvas p-6">
            <ModelDropdownPopup :data="modelData" :on-search-query-change="query => modelQuery = query" />
            <SessionHistoryPopover :data="historyData" :on-search-query-change="query => sessionQuery = query" />
        </div>`,
    }),
};
