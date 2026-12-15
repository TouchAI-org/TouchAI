import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { computed, defineComponent, provide, ref } from 'vue';

import {
    type SearchWindowApi,
    searchWindowApiKey,
    type SearchWindowState,
} from '@/app/api/windows/presentation';
import { Button } from '@/components/ui/button';
import type { ToolPermissionMode } from '@/config/permissions';
import { MODEL_PICKER_MIN_HEIGHT, SearchWindowHeightMode } from '@/config/searchWindow';
import { setLocale } from '@/i18n';
import ModelDropdownPopup from '@/views/SearchView/components/ModelDropdownPopup/index.vue';
import SearchOverlayHost from '@/views/SearchView/components/SearchOverlayHost/index.vue';
import { useSearchWindowResize } from '@/views/SearchView/composables/useSearchWindowResize';
import type { ModelDropdownData } from '@/views/SearchView/types';

import { previewModelItems } from './search-view/modelCatalog';
import { providePreviewCapabilities } from './search-view/previewDeps';

const PositionedPicker = defineComponent({
    components: { UiButton: Button, ModelDropdownPopup, SearchOverlayHost },
    setup() {
        const frame = ref<HTMLElement | null>(null);
        const editor = ref<HTMLElement | null>(null);
        const trigger = ref<InstanceType<typeof Button> | null>(null);
        const anchor = computed(() => trigger.value?.$el ?? null);
        const open = ref(false);
        const query = ref('');
        const selected = ref('');
        const permissionMode = ref<ToolPermissionMode>('ask');
        const geometry = useSearchWindowResize({
            target: frame,
            inputArea: editor,
            frame,
            sessionCount: ref(1),
            quickSearchOpen: ref(false),
            defaultSize: ref({ width: 750, height: 60 }),
            ready: ref(true),
            resizeEnabled: ref(false),
        });
        const data = computed<ModelDropdownData>(() => ({
            permissionMode: permissionMode.value,
            speedMode: 'standard',
            activeModelId: previewModelItems[0]!.modelId,
            activeProviderId: previewModelItems[0]!.providerId,
            selectedModelId: '',
            selectedProviderId: null,
            searchQuery: query.value,
            toggleShortcut: null,
            models: previewModelItems,
        }));

        return {
            ...geometry,
            minimumContentHeight: MODEL_PICKER_MIN_HEIGHT,
            frame,
            editor,
            trigger,
            anchor,
            open,
            query,
            selected,
            permissionMode,
            data,
            select: async (id: number) => {
                selected.value = previewModelItems.find((model) => model.id === id)!.name;
                open.value = false;
            },
        };
    },
    template: `<div v-if="contentReady" ref="frame" data-testid="overlay-window" class="flex flex-col bg-background-primary font-serif" :style="panelStyle">
        <div class="flex justify-end p-2"><UiButton data-testid="maximize" :aria-pressed="effectiveWindowMaximized" @click="toggleMaximize">Maximize</UiButton></div>
        <div class="min-h-0 flex-1"><output>{{ selected }}</output></div>
        <div ref="editor" data-testid="editor-row" class="hairline-t flex h-15 shrink-0 items-center px-3">
            <UiButton ref="trigger" data-testid="model-trigger" @click="open = !open">Claude Sonnet 4.5</UiButton>
        </div>
    </div>
    <SearchOverlayHost :open="open" :anchor="anchor" :position-anchor="editor" :layout-target="frame" :left-align-element="frame"
        preferred-side="bottom" :allow-flip="false" :gap="5" :minimum-content-height="minimumContentHeight" :max-viewport-height="overlayMaxViewportHeight"
        :min-viewport-top="overlayMinViewportTop" :min-viewport-left="overlayMinViewportLeft" :max-viewport-right="overlayMaxViewportRight"
        @outside-click="open = false">
        <ModelDropdownPopup :data="data" :on-permission-mode-select="mode => permissionMode = mode" :on-search-query-change="value => query = value" :on-model-select="select" @close="open = false" />
    </SearchOverlayHost>`,
});

export default { title: 'Views/Search overlay position' } satisfies Meta;

export const Conversation: StoryObj = {
    render: () => ({
        components: { PositionedPicker },
        setup() {
            providePreviewCapabilities();
            setLocale('zh-CN');
            const state: SearchWindowState = {
                defaults: { width: 750, height: 60 },
                currentWidth: 750,
                currentHeight: 300,
                heightMode: SearchWindowHeightMode.Auto,
                monitorHost: true,
                rendererScaleFactor: window.devicePixelRatio,
            };
            const noop = async () => {};
            provide<Partial<SearchWindowApi>>(searchWindowApiKey, {
                getSearchWindowState: async () => state,
                isVisible: async () => true,
                outerPosition: async () => ({ x: 0, y: 0 }),
                currentMonitor: async () => ({
                    name: 'Preview',
                    position: { x: 0, y: 0 },
                    size: {
                        width: window.innerWidth * window.devicePixelRatio,
                        height: window.innerHeight * window.devicePixelRatio,
                    },
                    workArea: {
                        position: { x: 0, y: 0 },
                        size: {
                            width: window.innerWidth * window.devicePixelRatio,
                            height: window.innerHeight * window.devicePixelRatio,
                        },
                    },
                    scaleFactor: window.devicePixelRatio,
                }),
                onResized: async (listener) => {
                    window.addEventListener('resize', listener);
                    return () => window.removeEventListener('resize', listener);
                },
                onMoved: async () => noop,
                onScaleChanged: async () => noop,
                setSearchWindowDefaults: async (defaults) => defaults,
                setSearchWindowMinSize: noop,
                setSearchWindowAllowHeightOverride: noop,
            });
        },
        template: '<PositionedPicker />',
    }),
};
