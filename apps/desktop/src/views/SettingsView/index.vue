<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import LoadingState from '@components/LoadingState.vue';
    import { useScrollbarStabilizer } from '@composables/useScrollbarStabilizer';
    import { useScrollFade } from '@composables/useScrollFade';
    import {
        type Component,
        type ComponentPublicInstance,
        computed,
        defineAsyncComponent,
        nextTick,
        onBeforeUnmount,
        onMounted,
        ref,
        watch,
    } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import { AppEvent, eventService } from '@/app/api/settings/events';
    import { useUpdatesApi } from '@/app/api/updates';
    import {
        type SettingsResizeDirection,
        type StopWindowListener,
        useSettingsWindowApi,
    } from '@/app/api/windows/presentation';
    import { locale, t } from '@/i18n';

    import GeneralView from './components/General/index.vue';
    import NavigationSidebar, {
        type NavigationSection,
        type ShowUpdateSettingsOptions,
    } from './components/NavigationSidebar.vue';
    import SettingsWindowTitleBar from './components/SettingsWindowTitleBar.vue';
    import { createSectionPreloader } from './sectionPreloader';
    import { readScrollTop, resolveRestoredScrollTop } from './sectionScrollMemory';
    import type { SettingsSearchResult } from './settingsSearch';

    const updates = useUpdatesApi();

    defineOptions({
        name: 'SettingsWindowView',
    });

    const sectionLoaderBySection = new Map<
        NavigationSection,
        () => Promise<{ default: Component }>
    >();
    function defineSectionView(
        section: NavigationSection,
        loader: () => Promise<{ default: Component }>
    ) {
        sectionLoaderBySection.set(section, loader);
        return defineAsyncComponent(loader);
    }

    const ShortcutsView = defineSectionView(
        'shortcuts',
        () => import('./components/Shortcuts/index.vue')
    );
    const AiServicesView = defineSectionView(
        'ai-services',
        () => import('./components/AiServices/index.vue')
    );
    const UsageView = defineSectionView('usage', () => import('./components/Usage/index.vue'));
    const BuiltInToolsView = defineSectionView(
        'built-in-tools',
        () => import('./components/BuiltInTools/index.vue')
    );
    const ComputerUseView = defineSectionView(
        'computer-use',
        () => import('./components/ComputerUse/index.vue')
    );
    const SearchView = defineSectionView('search', () => import('./components/Search/index.vue'));
    const PrivacyFilterView = defineSectionView(
        'privacy-filter',
        () => import('./components/PrivacyFilter/index.vue')
    );
    const BrowserView = defineSectionView(
        'browser',
        () => import('./components/Browser/index.vue')
    );
    const McpToolsView = defineSectionView(
        'mcp-tools',
        () => import('./components/McpTools/index.vue')
    );
    const SkillsView = defineSectionView('skills', () => import('./components/Skills/index.vue'));
    const DataManagementView = defineSectionView(
        'data-management',
        () => import('./components/DataManagement/index.vue')
    );
    interface SettingsContentSection {
        component: Component;
        scrollable?: boolean;
    }

    function defineSettingsContentSections(
        sections: Record<NavigationSection, SettingsContentSection>
    ) {
        return sections;
    }

    const settingsContentSections = defineSettingsContentSections({
        general: {
            component: GeneralView,
            scrollable: true,
        },
        shortcuts: {
            component: ShortcutsView,
            scrollable: true,
        },
        'ai-services': {
            component: AiServicesView,
        },
        usage: {
            component: UsageView,
            scrollable: true,
        },
        'built-in-tools': {
            component: BuiltInToolsView,
        },
        'computer-use': {
            component: ComputerUseView,
            scrollable: true,
        },
        search: {
            component: SearchView,
            scrollable: true,
        },
        browser: {
            component: BrowserView,
            scrollable: true,
        },
        'privacy-filter': {
            component: PrivacyFilterView,
            scrollable: true,
        },
        'mcp-tools': {
            component: McpToolsView,
        },
        skills: {
            component: SkillsView,
        },
        'data-management': {
            component: DataManagementView,
            scrollable: true,
        },
    });

    const activeSection = ref<NavigationSection>('general');
    const sectionPreloader = createSectionPreloader({
        load: async (section) => {
            await sectionLoaderBySection.get(section as NavigationSection)?.();
        },
        onError: (section, error) => {
            log.warn(`[SettingsView] Failed to preload section ${section}:`, error);
        },
    });

    function handlePrefetchSection(section: NavigationSection) {
        sectionPreloader.prefetch(section, { priority: true });
    }
    const uncachedSections = [
        'SettingsGeneralSection',
        'SettingsShortcutsSection',
        'SettingsSearchSection',
        'SettingsPrivacyFilterSection',
        'SettingsBrowserSection',
        'SettingsMcpToolsSection',
        'SettingsSkillsSection',
        'SettingsDataManagementSection',
    ];
    let preloadFrame: number | null = null;
    let unlistenSettingsOpened: StopWindowListener | null = null;
    let unlistenShowUpdates: StopWindowListener | null = null;
    let unmounted = false;
    let previousWindowSurfaceAttribute: string | undefined;
    const contentScrollRef = ref<HTMLElement | null>(null);
    const contentElementRef = ref<HTMLElement | null>(null);
    const activeViewRef = ref<ComponentPublicInstance | null>(null);
    const resolvedSection = ref<NavigationSection | null>(null);
    const pendingUpdateRequest = ref<ShowUpdateSettingsOptions | null>(null);
    let pendingSearchResult: SettingsSearchResult | null = null;
    let searchTargetObserver: MutationObserver | null = null;
    let searchTargetTimeout: ReturnType<typeof setTimeout> | null = null;
    const SEARCH_TARGET_TIMEOUT_MS = 5000;
    useScrollbarStabilizer(contentScrollRef);
    const { scrollFadeStyle } = useScrollFade(contentScrollRef);
    const activeContentSection = computed(() => settingsContentSections[activeSection.value]);
    // 每个设置分区各记一份滚动位置：容器只有一个，不记就会互相污染。
    const sectionScrollSnapshots = new Map<NavigationSection, number>();
    let scrollRestoreSection: NavigationSection | null = null;

    /** 记录当前分区的滚动位置（切走之前调用）。 */
    function rememberSectionScroll() {
        const scrollTop = readScrollTop(contentElementRef.value);
        if (scrollTop !== null) {
            sectionScrollSnapshots.set(activeSection.value, scrollTop);
        }
    }

    /** 切回分区时恢复它自己的滚动位置（或从顶部开始）。 */
    async function restoreSectionScroll(section: NavigationSection) {
        await nextTick();
        const element = contentElementRef.value;
        if (!element || unmounted || section !== activeSection.value) {
            return;
        }

        element.scrollTop = resolveRestoredScrollTop(
            sectionScrollSnapshots.get(section),
            element.scrollHeight,
            element.clientHeight
        );
    }

    const currentWindow = useSettingsWindowApi();
    const settingsResizeHandles: ReadonlyArray<{
        id: string;
        direction: SettingsResizeDirection;
    }> = [
        { id: 'north', direction: 'North' },
        { id: 'east', direction: 'East' },
        { id: 'south', direction: 'South' },
        { id: 'west', direction: 'West' },
        { id: 'north-east', direction: 'NorthEast' },
        { id: 'south-east', direction: 'SouthEast' },
        { id: 'south-west', direction: 'SouthWest' },
        { id: 'north-west', direction: 'NorthWest' },
    ];

    async function startSettingsWindowResize(
        event: PointerEvent,
        direction: SettingsResizeDirection
    ) {
        if (event.button !== 0 || event.isPrimary === false) {
            return;
        }

        event.preventDefault();
        event.stopPropagation();
        try {
            await currentWindow.startResizeDragging(direction);
        } catch (error) {
            log.warn('[SettingsView] Failed to start native window resize:', error);
        }
    }

    const cancelPendingSearch = () => {
        pendingSearchResult = null;
        searchTargetObserver?.disconnect();
        searchTargetObserver = null;
        if (searchTargetTimeout !== null) clearTimeout(searchTargetTimeout);
        searchTargetTimeout = null;
    };

    const handleNavigate = (section: NavigationSection) => {
        cancelPendingSearch();
        pendingUpdateRequest.value = null;
        rememberSectionScroll();
        if (activeSection.value !== section) resolvedSection.value = null;
        activeSection.value = section;
        scrollRestoreSection = section;
        if (resolvedSection.value === section) void restoreSectionScroll(section);
        sectionPreloader.prefetch(section, { priority: true });
    };

    const findSearchTarget = (result: SettingsSearchResult) =>
        result.targetId
            ? contentElementRef.value?.querySelector(
                  `[data-settings-search-target="${result.targetId}"]`
              )
            : null;

    const scrollToSearchResult = (result: SettingsSearchResult, target: Element | null) => {
        if (pendingSearchResult !== result || activeSection.value !== result.section) return;
        target?.closest('details')?.setAttribute('open', '');
        (target ?? contentScrollRef.value ?? contentElementRef.value)?.scrollIntoView({
            block: target ? 'center' : 'start',
            behavior: 'smooth',
        });
        cancelPendingSearch();
    };

    const locateSearchResult = (result: SettingsSearchResult) => {
        if (pendingSearchResult !== result || activeSection.value !== result.section) return;
        const target = findSearchTarget(result);
        if (target || !result.targetId) {
            scrollToSearchResult(result, target ?? null);
            return;
        }

        const content = contentElementRef.value;
        if (!content) return;
        searchTargetObserver?.disconnect();
        if (searchTargetTimeout !== null) clearTimeout(searchTargetTimeout);
        searchTargetObserver = new MutationObserver(() => {
            const appearedTarget = findSearchTarget(result);
            if (appearedTarget) scrollToSearchResult(result, appearedTarget);
        });
        searchTargetObserver.observe(content, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['data-settings-search-target'],
        });
        searchTargetTimeout = setTimeout(() => {
            scrollToSearchResult(result, null);
        }, SEARCH_TARGET_TIMEOUT_MS);

        const appearedTarget = findSearchTarget(result);
        if (appearedTarget) scrollToSearchResult(result, appearedTarget);
    };

    const handleSearchSelect = async (result: SettingsSearchResult) => {
        cancelPendingSearch();
        scrollRestoreSection = null;
        rememberSectionScroll();
        if (activeSection.value !== result.section) resolvedSection.value = null;
        pendingSearchResult = result;
        activeSection.value = result.section;
        await nextTick();

        if (pendingSearchResult === result && resolvedSection.value === result.section) {
            locateSearchResult(result);
        }
    };

    type UpdateSettingsView = ComponentPublicInstance & {
        checkAndOpenUpdates?: () => Promise<void> | void;
    };

    const invokePendingUpdateRequest = async () => {
        if (!pendingUpdateRequest.value || activeSection.value !== 'general') {
            return false;
        }

        const generalView = activeViewRef.value as UpdateSettingsView | null;
        const openUpdates = generalView?.checkAndOpenUpdates;
        if (!openUpdates) {
            return false;
        }

        pendingUpdateRequest.value = null;
        try {
            await openUpdates();
        } catch (error) {
            log.warn('[SettingsView] Failed to open update details:', error);
        }
        return true;
    };

    const handleContentResolved = async () => {
        const section = activeSection.value;
        await nextTick();
        if (section !== activeSection.value) return;

        resolvedSection.value = section;
        if (scrollRestoreSection === section) {
            scrollRestoreSection = null;
            await restoreSectionScroll(section);
        }
        if (section === 'general') {
            void invokePendingUpdateRequest();
        }
        if (pendingSearchResult?.section === section) {
            locateSearchResult(pendingSearchResult);
        }
    };

    const scrollGeneralUpdateSectionIntoView = async (options?: ShowUpdateSettingsOptions) => {
        cancelPendingSearch();
        scrollRestoreSection = null;
        pendingUpdateRequest.value = options?.checkAndOpen ? options : null;
        activeSection.value = 'general';
        await nextTick();
        window.setTimeout(() => {
            if (unmounted || activeSection.value !== 'general') return;
            document.querySelector('[data-settings-update-section="true"]')?.scrollIntoView({
                block: 'start',
                behavior: 'smooth',
            });
        }, 0);
        void invokePendingUpdateRequest();
    };

    const setContentScrollElement = (element: Element | ComponentPublicInstance | null) => {
        contentElementRef.value = element instanceof HTMLElement ? element : null;
        contentScrollRef.value =
            activeContentSection.value.scrollable && element instanceof HTMLElement
                ? element
                : null;
    };

    function syncNativeWindowTitle() {
        if (!currentWindow?.setTitle) {
            return;
        }

        currentWindow.setTitle(`TouchAI - ${t('common.settings')}`).catch((error) => {
            log.error('[SettingsView] Failed to update native window title:', error);
        });
    }

    function checkForUpdatesOnOpen() {
        void updates.checkNow('settings-open').catch((error) => {
            log.warn('[SettingsView] Failed to check for updates:', error);
        });
    }

    onMounted(() => {
        previousWindowSurfaceAttribute = document.documentElement.dataset.windowSurface;
        document.documentElement.dataset.windowSurface = 'settings';
        syncNativeWindowTitle();
        checkForUpdatesOnOpen();
        if (new URLSearchParams(window.location.hash.split('?')[1]).get('section') === 'updates') {
            void scrollGeneralUpdateSectionIntoView({ checkAndOpen: true });
        }
        void eventService
            .on(AppEvent.SETTINGS_SHOW_UPDATES, () => {
                void scrollGeneralUpdateSectionIntoView({ checkAndOpen: true });
            })
            .then((unlisten) => {
                if (unmounted) unlisten();
                else unlistenShowUpdates = unlisten;
            })
            .catch((error) => {
                log.warn('[SettingsView] Failed to listen for update navigation:', error);
            });
        void eventService
            .on(AppEvent.SETTINGS_WINDOW_OPENED, checkForUpdatesOnOpen)
            .then((unlisten) => {
                if (unmounted) {
                    unlisten();
                } else {
                    unlistenSettingsOpened = unlisten;
                }
            })
            .catch((error) => {
                log.warn('[SettingsView] Failed to listen for settings opens:', error);
            });
        // Warm code after the shell renders, one section at a time at idle priority.
        // hover/focus prefetch can still jump ahead of this queue.
        preloadFrame = requestAnimationFrame(() => {
            preloadFrame = null;
            for (const section of sectionLoaderBySection.keys()) {
                sectionPreloader.prefetch(section);
            }
        });
    });

    watch(locale, syncNativeWindowTitle);

    onBeforeUnmount(() => {
        unmounted = true;
        if (document.documentElement.dataset.windowSurface === 'settings') {
            if (previousWindowSurfaceAttribute === undefined) {
                delete document.documentElement.dataset.windowSurface;
            } else {
                document.documentElement.dataset.windowSurface = previousWindowSurfaceAttribute;
            }
        }
        sectionPreloader.dispose();
        cancelPendingSearch();
        unlistenSettingsOpened?.();
        unlistenShowUpdates?.();
        if (preloadFrame !== null) {
            cancelAnimationFrame(preloadFrame);
            preloadFrame = null;
        }
    });
</script>

<template>
    <div
        class="settings-window-frame window-frame relative h-screen w-screen overflow-hidden bg-transparent"
        data-testid="settings-view"
        data-window-surface="settings"
    >
        <div
            v-for="handle in settingsResizeHandles"
            :key="handle.id"
            :data-testid="`settings-resize-handle-${handle.id}`"
            :data-settings-resize-direction="handle.direction"
            aria-hidden="true"
            class="pointer-events-auto absolute z-40 touch-none select-none"
            @pointerdown="startSettingsWindowResize($event, handle.direction)"
        />

        <div
            class="window-shell window-shell-floating relative h-full w-full bg-canvas-sunken font-serif text-compact"
            data-testid="settings-window-shell"
        >
            <div
                class="settings-shell-clip absolute overflow-hidden"
                data-testid="settings-shell-clip"
            >
                <div
                    class="settings-shell-frame absolute flex flex-col overflow-hidden"
                    data-testid="settings-shell-frame"
                >
                    <SettingsWindowTitleBar />

                    <div
                        class="flex min-h-0 min-w-0 flex-1 overflow-hidden"
                        data-tooltip-boundary="window"
                    >
                        <NavigationSidebar
                            :active-section="activeSection"
                            @navigate="handleNavigate"
                            @prefetch-section="handlePrefetchSection"
                            @search-select="handleSearchSelect"
                            @show-update-settings="scrollGeneralUpdateSectionIntoView"
                        />

                        <main
                            class="hairline relative my-2 mr-2 min-h-0 min-w-0 flex-1 overflow-hidden rounded-card bg-surface-raised shadow-card"
                            data-testid="settings-content-shell"
                        >
                            <div
                                :ref="setContentScrollElement"
                                :data-scrollbar="
                                    activeContentSection.scrollable ? 'hidden' : undefined
                                "
                                :class="[
                                    't-page h-full w-full',
                                    activeContentSection.scrollable
                                        ? 'settings-scrollbar settings-scroll-fade overflow-y-auto'
                                        : '',
                                ]"
                                :style="scrollFadeStyle"
                            >
                                <KeepAlive :exclude="uncachedSections">
                                    <Suspense :timeout="0" @resolve="handleContentResolved">
                                        <component
                                            :is="activeContentSection.component"
                                            :key="activeSection"
                                            ref="activeViewRef"
                                            v-on="
                                                activeSection === 'general'
                                                    ? {
                                                          'show-update-settings':
                                                              scrollGeneralUpdateSectionIntoView,
                                                      }
                                                    : {}
                                            "
                                        />
                                        <template #fallback>
                                            <LoadingState variant="brand" fill="min" />
                                        </template>
                                    </Suspense>
                                </KeepAlive>
                            </div>
                        </main>
                    </div>
                </div>
            </div>

            <div id="settings-modal-root" class="pointer-events-none absolute inset-0 z-50" />
        </div>
    </div>
</template>

<style scoped>
    /*
     * Settings keeps the pre-unification neutral palette. Scope the role
     * overrides to this window; document-level Settings portals inherit the
     * same values through the synchronized data-window-surface attribute.
     */
    .settings-window-frame,
    :global(:root[data-window-surface='settings']) {
        --color-background-primary: #f4f4f2;
        --color-background: #f4f4f2;
        --color-canvas-sunken: #f4f4f2;
        --color-surface-raised: #ffffff;
        --color-surface-floating: #ffffff;
        --color-settings-surface: #ffffff;
        --color-surface-sunken: #f4f4f2;
        --color-surface-hover: #f1f1ef;
        --color-surface-hover-soft: #eeeeec;
        --color-surface-active: #ececea;
        --color-surface-active-strong: #e2e2df;
        --color-surface-selected: #e9e9e7;
        --color-surface-neutral-soft: #f4f4f2;
        --color-surface-neutral: #eeeeec;
        --color-metric-card: #ffffff;
        --color-metric-surface: #fafafa;
        --color-card: #ffffff;
        --color-card-sunken: #f7f7f6;
        --color-popover: #ffffff;
        --color-muted: #f4f4f2;
        --color-muted-foreground: #737373;
        --color-settings-text: #0a0a0a;
        --color-text-heading: #0a0a0a;
        --color-text-primary: #404040;
        --color-text-secondary: #525252;
        --color-text-tertiary: #737373;
        --color-border: #e5e5e5;
        --color-border-subtle: #e5e5e5;
        --color-border-strong: #d4d4d4;
        --color-card-border: #e5e5e5;
        --color-hairline: #e5e5e5;
        --color-control: #404040;
        --color-control-hover: #171717;
        --color-control-disabled: #d4d4d4;
        --color-control-foreground: #ffffff;
        --color-primary: #404040;
        --color-secondary: #f4f4f2;
        --color-accent: #f4f4f2;
        --color-focus: #737373;
        --color-selection-bg: #e5e5e5;
        --shadow-card: 0 10px 24px rgb(15 23 42 / 0.03);
    }

    .settings-shell-clip {
        --settings-shell-edge: 1px;
        inset: var(--settings-shell-edge);
        border-radius: calc(var(--radius-window) - var(--settings-shell-edge));
        corner-shape: inherit;
    }

    /* Match the inset window stroke without moving the title bar or contents. */
    .settings-shell-frame {
        inset: calc(-1 * var(--settings-shell-edge));
    }

    :global(:root[data-window-maximized='true']) .settings-shell-clip {
        --settings-shell-edge: 0px;
        border-radius: 0;
    }

    [data-settings-resize-direction='North'] {
        top: calc(var(--window-frame-gutter) - 4px);
        right: var(--window-frame-gutter);
        left: var(--window-frame-gutter);
        height: 8px;
        cursor: ns-resize;
    }

    [data-settings-resize-direction='South'] {
        right: var(--window-frame-gutter);
        bottom: calc(var(--window-frame-gutter) - 4px);
        left: var(--window-frame-gutter);
        height: 8px;
        cursor: ns-resize;
    }

    [data-settings-resize-direction='West'] {
        top: var(--window-frame-gutter);
        bottom: var(--window-frame-gutter);
        left: calc(var(--window-frame-gutter) - 4px);
        width: 8px;
        cursor: ew-resize;
    }

    [data-settings-resize-direction='East'] {
        top: var(--window-frame-gutter);
        right: calc(var(--window-frame-gutter) - 4px);
        bottom: var(--window-frame-gutter);
        width: 8px;
        cursor: ew-resize;
    }

    [data-settings-resize-direction='NorthWest'],
    [data-settings-resize-direction='NorthEast'],
    [data-settings-resize-direction='SouthWest'],
    [data-settings-resize-direction='SouthEast'] {
        width: 14px;
        height: 14px;
    }

    [data-settings-resize-direction='NorthWest'] {
        top: calc(var(--window-frame-gutter) - 7px);
        left: calc(var(--window-frame-gutter) - 7px);
        cursor: nwse-resize;
    }

    [data-settings-resize-direction='NorthEast'] {
        top: calc(var(--window-frame-gutter) - 7px);
        right: calc(var(--window-frame-gutter) - 7px);
        cursor: nesw-resize;
    }

    [data-settings-resize-direction='SouthWest'] {
        bottom: calc(var(--window-frame-gutter) - 7px);
        left: calc(var(--window-frame-gutter) - 7px);
        cursor: nesw-resize;
    }

    [data-settings-resize-direction='SouthEast'] {
        right: calc(var(--window-frame-gutter) - 7px);
        bottom: calc(var(--window-frame-gutter) - 7px);
        cursor: nwse-resize;
    }

    :global(:root[data-window-maximized='true'] [data-settings-resize-direction]) {
        display: none;
    }

    :global(:root[data-platform='macos'] [data-settings-resize-direction]) {
        display: none;
    }
</style>
