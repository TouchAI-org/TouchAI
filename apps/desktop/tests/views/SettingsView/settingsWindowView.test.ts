import { emit } from '@tauri-apps/api/event';
import { createUpdateClientBoundary } from '@tests/utils/updateClient';
import { createTestWindowPresentation } from '@tests/utils/windowPresentation';
import { config } from '@vue/test-utils';
import { enableAutoUnmount, flushPromises, mount, shallowMount } from '@vue/test-utils';
import { beforeEach as beforePresentation } from 'vitest';
import { afterEach, beforeEach, vi } from 'vitest';
import { h, onMounted, ref, type VNodeChild } from 'vue';

import { AppEvent } from '@/app/api/settings/events';
import { updatesApiKey } from '@/app/api/updates';
import { tooltipBoundary } from '@/components/ui/tooltip/presentation';
import SettingsWindowView from '@/views/SettingsView/index.vue';

import { useTestPrivacyApi } from '../../utils/privacyApi';

useTestPrivacyApi();
enableAutoUnmount(afterEach);

/*
 * 标题栏的窗口控制按钮现在包在 ui/Tooltip 里。reka-ui 的 TooltipContent 通过
 * Teleport 渲染，在 jsdom 下会因 insertBefore 失败而抛错。
 * 这些用例验证的是窗口控制与导航行为，不是提示气泡本身，
 * 所以把 Tooltip 降级为只渲染默认插槽。
 */
vi.mock('@components/ui/tooltip', () => ({
    Tooltip: {
        name: 'Tooltip',
        template: '<div><slot /></div>',
    },
    TooltipTrigger: {
        name: 'TooltipTrigger',
        template: '<div><slot /></div>',
    },
    TooltipContent: {
        name: 'TooltipContent',
        template: '<div><slot /></div>',
    },
}));

const windowApiMock = vi.hoisted(() => ({
    currentWindow: {
        label: 'settings',
        close: vi.fn().mockResolvedValue(undefined),
        isMaximized: vi.fn().mockResolvedValue(false),
        maximize: vi.fn().mockResolvedValue(undefined),
        minimize: vi.fn().mockResolvedValue(undefined),
        onResized: vi.fn().mockResolvedValue(() => undefined),
        startDragging: vi.fn().mockResolvedValue(undefined),
        startResizeDragging: vi.fn().mockResolvedValue(undefined),
        unmaximize: vi.fn().mockResolvedValue(undefined),
    },
}));

const sectionMountMocks = vi.hoisted(() => ({
    revealAiServicesTarget: undefined as (() => void) | undefined,
}));

const updateServiceMock = vi.hoisted(() => ({
    checkNow: vi.fn().mockResolvedValue(true),
    checkAndOpenUpdates: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@components/AppIcon.vue', () => ({
    default: {
        name: 'AppIconStub',
        props: ['name'],
        template: '<span data-testid="app-icon" :data-name="name" />',
    },
}));

vi.mock('@components/LoadingState.vue', () => ({
    default: {
        name: 'LoadingState',
        props: ['message', 'fill', 'variant'],
        template:
            '<div data-testid="loading-state" :data-message="message" :data-fill="fill" :data-variant="variant">{{ message }}</div>',
    },
}));

vi.mock('@tauri-apps/api/window', () => ({
    getCurrentWindow: () => windowApiMock.currentWindow,
}));

vi.mock('@/views/SettingsView/components/General/index.vue', () => ({
    __esModule: true,
    default: {
        name: 'GeneralView',
        emits: ['show-update-settings'],
        setup(_: unknown, { expose }: { expose: (exposed: object) => void }) {
            expose({ checkAndOpenUpdates: updateServiceMock.checkAndOpenUpdates });
            return {};
        },
        template:
            '<section data-testid="general-view-stub"><div data-settings-update-section="true" /></section>',
    },
}));

vi.mock('@/views/SettingsView/components/Shortcuts/index.vue', () => ({
    __esModule: true,
    default: {
        name: 'ShortcutsView',
        template:
            '<section data-testid="shortcuts-view-stub"><div data-settings-search-target="activation-shortcut" /></section>',
    },
}));

vi.mock('@/views/SettingsView/components/AiServices/index.vue', () => ({
    __esModule: true,
    default: {
        name: 'SettingsAiServicesSection',
        props: ['modelSetupRequest'],
        setup(props: { modelSetupRequest?: { target: string; id: number } | null }) {
            const targetVisible = ref(false);
            const modelFilter = ref('');
            onMounted(() => {
                sectionMountMocks.revealAiServicesTarget = () => {
                    targetVisible.value = true;
                };
            });
            return () =>
                h(
                    'section',
                    {
                        'data-testid': 'ai-services-view-stub',
                        'data-target': props.modelSetupRequest?.target,
                        'data-request': props.modelSetupRequest?.id,
                    },
                    [
                        h('input', {
                            'data-testid': 'ai-services-model-filter',
                            value: modelFilter.value,
                            onInput: (event: Event) => {
                                modelFilter.value = (event.target as HTMLInputElement).value;
                            },
                        }),
                        targetVisible.value
                            ? h('div', { 'data-settings-search-target': 'models' })
                            : null,
                    ]
                );
        },
    },
}));

vi.mock('@/views/SettingsView/components/BuiltInTools/index.vue', () => ({
    __esModule: true,
    default: {
        name: 'SettingsBuiltInToolsSection',
        setup() {
            return () => h('section', { 'data-testid': 'built-in-tools-view-stub' });
        },
    },
}));

vi.mock('@/views/SettingsView/components/McpTools/index.vue', () => ({
    __esModule: true,
    default: {
        name: 'McpToolsView',
        template: '<section data-testid="mcp-tools-view-stub" />',
    },
}));

vi.mock('@/views/SettingsView/components/DataManagement/index.vue', () => ({
    __esModule: true,
    default: {
        name: 'DataManagementView',
        template: '<section data-testid="data-management-view-stub" />',
    },
}));

vi.mock('@/views/SettingsView/components/Search/index.vue', () => ({
    __esModule: true,
    default: { name: 'SearchView', template: '<section />' },
}));

vi.mock('@/views/SettingsView/components/Browser/index.vue', () => ({
    __esModule: true,
    default: { name: 'BrowserView', template: '<section />' },
}));

vi.mock('@/views/SettingsView/components/NavigationSidebar.vue', () => ({
    default: {
        name: 'NavigationSidebar',
        props: ['activeSection'],
        emits: ['navigate', 'ready', 'search-select', 'show-update-settings'],
        mounted(this: { $emit: (event: 'ready') => void }) {
            this.$emit('ready');
        },
        template: '<aside data-testid="settings-sidebar-stub" />',
    },
}));

const navigationSidebarStub = {
    name: 'NavigationSidebar',
    props: ['activeSection'],
    emits: ['navigate', 'ready', 'search-select', 'show-update-settings'],
    mounted(this: { $emit: (event: 'ready') => void }) {
        this.$emit('ready');
    },
    template: '<aside data-testid="settings-sidebar-stub" />',
};

const mountSettingsWindow = (suspenseTemplate = '<div><slot /></div>') =>
    shallowMount(SettingsWindowView, {
        global: {
            /*
             * shallowMount 默认把子组件 stub 成空元素。标题栏按钮现在包在
             * ui/Tooltip 里，若 stub 不渲染默认插槽，按钮就不存在了。
             */
            renderStubDefaultSlot: true,
            stubs: {
                NavigationSidebar: navigationSidebarStub,
                SettingsWindowTitleBar: false,
                /*
                 * The window controls keep their accessible name on the primitive root, so a
                 * shallow stub would hide the `aria-label` this test asserts.
                 */
                UiWindowControlButton: false,
                KeepAlive: false,
                Suspense: {
                    name: 'SuspenseStub',
                    emits: ['resolve'],
                    template: suspenseTemplate,
                },
            },
        },
    });

let updatesBoundary: Awaited<ReturnType<typeof createUpdateClientBoundary>>;

describe('user opens the settings window', () => {
    beforeEach(async () => {
        updatesBoundary = await createUpdateClientBoundary();
        Reflect.set(config.global.provide, updatesApiKey, updatesBoundary.client.updates);
        vi.useFakeTimers();
        updatesBoundary.checkNow.mockClear();
        updateServiceMock.checkAndOpenUpdates.mockReset().mockResolvedValue(undefined);
        sectionMountMocks.revealAiServicesTarget = undefined;
        windowApiMock.currentWindow.close.mockClear();
        windowApiMock.currentWindow.isMaximized.mockResolvedValue(false);
        windowApiMock.currentWindow.isMaximized.mockClear();
        windowApiMock.currentWindow.maximize.mockClear();
        windowApiMock.currentWindow.minimize.mockClear();
        windowApiMock.currentWindow.onResized.mockClear();
        windowApiMock.currentWindow.onResized.mockResolvedValue(() => undefined);
        windowApiMock.currentWindow.startDragging.mockClear();
        windowApiMock.currentWindow.startResizeDragging.mockClear();
        windowApiMock.currentWindow.unmaximize.mockClear();
    });

    afterEach(async () => {
        await updatesBoundary.dispose();
        delete document.documentElement.dataset.windowSurface;
        Reflect.deleteProperty(config.global.provide, updatesApiKey);
        vi.useRealTimers();
    });

    it.each(['models', 'default-model'])(
        'user requests %s when settings is closed then opens the requested models section',
        async (target) => {
            const originalUrl = window.location.href;
            window.history.replaceState(null, '', `#/settings?section=${target}`);
            const wrapper = mount(SettingsWindowView, {
                global: { stubs: { NavigationSidebar: navigationSidebarStub } },
            });
            try {
                await flushPromises();
                expect(
                    wrapper.get('[data-testid="ai-services-view-stub"]').attributes('data-target')
                ).toBe(target);
            } finally {
                wrapper.unmount();
                window.history.replaceState(null, '', originalUrl);
            }
        }
    );

    it('user requests a model guide when settings is already open then navigates there and accepts later guidance again', async () => {
        const wrapper = mount(SettingsWindowView, {
            global: { stubs: { NavigationSidebar: navigationSidebarStub } },
        });
        try {
            await flushPromises();
            await emit(AppEvent.SETTINGS_SHOW_MODELS, 'default-model');
            await flushPromises();
            const first = wrapper
                .get('[data-testid="ai-services-view-stub"]')
                .attributes('data-request');
            expect(
                wrapper.get('[data-testid="ai-services-view-stub"]').attributes('data-target')
            ).toBe('default-model');
            wrapper.findComponent({ name: 'NavigationSidebar' }).vm.$emit('navigate', 'general');
            await flushPromises();
            await emit(AppEvent.SETTINGS_SHOW_MODELS, 'default-model');
            await flushPromises();
            expect(
                wrapper.get('[data-testid="ai-services-view-stub"]').attributes('data-request')
            ).not.toBe(first);
        } finally {
            wrapper.unmount();
        }
    });

    it('user checks for updates each time a settings window mounts', async () => {
        const wrapper = mountSettingsWindow();
        await flushPromises();
        await vi.advanceTimersToNextFrame();
        await flushPromises();

        expect(updatesBoundary.checkNow).toHaveBeenCalledWith('settings-open');
        wrapper.unmount();

        const reopened = mountSettingsWindow();
        await flushPromises();
        await vi.advanceTimersToNextFrame();
        await flushPromises();
        expect(updatesBoundary.checkNow).toHaveBeenCalledTimes(2);
        reopened.unmount();
    });

    it('user checks again when an existing settings window is opened', async () => {
        const wrapper = mountSettingsWindow();
        await flushPromises();
        await vi.advanceTimersToNextFrame();
        await flushPromises();
        updatesBoundary.checkNow.mockClear();

        await emit(AppEvent.SETTINGS_WINDOW_OPENED, null);
        await flushPromises();
        await vi.advanceTimersToNextFrame();
        await flushPromises();

        expect(updatesBoundary.checkNow).toHaveBeenCalledWith('settings-open');
        wrapper.unmount();
    });

    it('user closes settings before the first frame and no update check starts', async () => {
        const wrapper = mountSettingsWindow();
        wrapper.unmount();
        await vi.advanceTimersToNextFrame();
        await flushPromises();

        expect(updatesBoundary.checkNow).not.toHaveBeenCalled();
    });

    it('user sees the settings shell immediately without a full-window loading gate', async () => {
        const wrapper = mountSettingsWindow();

        expect(wrapper.get('[data-testid="settings-view"]').attributes('data-window-surface')).toBe(
            'settings'
        );
        expect(document.documentElement.dataset.windowSurface).toBe('settings');
        expect(wrapper.find('[data-testid="settings-loading-screen"]').exists()).toBe(false);
        expect(wrapper.get('[data-testid="settings-shell-frame"]').classes()).not.toContain(
            'opacity-0'
        );
        expect(wrapper.find('[data-testid="settings-sidebar-stub"]').exists()).toBe(true);

        await flushPromises();

        expect(wrapper.find('[data-testid="settings-window-header"]').exists()).toBe(false);
        expect(wrapper.find('[data-testid="settings-window-title"]').exists()).toBe(false);
        const titleBar = wrapper.get('[data-testid="settings-window-titlebar"]');

        expect(titleBar.attributes()).toHaveProperty('data-tauri-drag-region');
        expect(titleBar.find('[data-testid="settings-window-controls"]').exists()).toBe(true);
        expect(titleBar.element.parentElement).toBe(
            wrapper.get('[data-testid="settings-shell-frame"]').element
        );
        expect(wrapper.find('[data-testid="settings-content-drag-region"]').exists()).toBe(false);
        expect(wrapper.find('[data-testid="settings-shell-card"]').exists()).toBe(false);
        expect(wrapper.get('[data-testid="settings-shell-frame"]').classes()).toContain('flex-col');
        expect(wrapper.get('[data-testid="settings-content-shell"]').classes()).toContain('flex-1');
        expect(wrapper.get('[data-testid="settings-content-shell"]').find('button').exists()).toBe(
            false
        );
        expect(wrapper.get('.settings-scrollbar').attributes('data-scrollbar')).toBe('hidden');

        wrapper.unmount();
        expect(document.documentElement.dataset.windowSurface).toBeUndefined();
    });

    it('user given the settings window when inspecting a control in the body or a portal then its hint has room only below the title bar', async () => {
        const wrapper = mountSettingsWindow();
        document.body.append(wrapper.element);
        const portaledTrigger = document.createElement('button');
        document.body.append(portaledTrigger);
        try {
            const titleBar = wrapper.get('[data-testid="settings-window-titlebar"]').element;
            const content = wrapper.get('[data-testid="settings-content-shell"]').element;
            for (const trigger of [content, portaledTrigger] as HTMLElement[]) {
                const boundary = tooltipBoundary(trigger);
                expect(boundary).toBeDefined();
                expect(boundary?.contains(content)).toBe(true);
                expect(boundary?.contains(titleBar)).toBe(false);
            }
        } finally {
            portaledTrigger.remove();
            wrapper.unmount();
            wrapper.element.remove();
        }
    });

    it('user keeps working custom window controls above the settings content', async () => {
        const wrapper = mountSettingsWindow();

        await vi.runAllTimersAsync();
        await flushPromises();

        expect(wrapper.text()).not.toContain('返回');
        await flushPromises();
        await wrapper.get('[data-testid="settings-window-minimize"]').trigger('click');
        await wrapper.get('[data-testid="settings-window-maximize"]').trigger('click');
        await flushPromises();

        expect(windowApiMock.currentWindow.minimize).toHaveBeenCalledTimes(1);
        expect(windowApiMock.currentWindow.maximize).toHaveBeenCalledTimes(1);
        expect(
            wrapper.get('[data-testid="settings-window-maximize"]').attributes('aria-label')
        ).toBe('还原');

        windowApiMock.currentWindow.isMaximized.mockResolvedValue(true);
        await wrapper.get('[data-testid="settings-window-maximize"]').trigger('click');
        await flushPromises();
        await wrapper.get('[data-testid="settings-window-close"]').trigger('click');

        expect(windowApiMock.currentWindow.unmaximize).toHaveBeenCalledTimes(1);
        expect(windowApiMock.currentWindow.close).toHaveBeenCalledTimes(1);
    });

    it('user keeps content interactions out of the window drag region', async () => {
        const wrapper = mountSettingsWindow();

        await vi.runAllTimersAsync();
        await flushPromises();

        const content = wrapper.get('[data-testid="settings-content-shell"]');

        expect(content.attributes()).not.toHaveProperty('data-tauri-drag-region');

        await content.trigger('mousedown', { button: 0, clientX: 400, clientY: 20 });

        expect(windowApiMock.currentWindow.startDragging).not.toHaveBeenCalled();
    });

    it('user resizes the settings window from the visible edges and corners', async () => {
        const wrapper = mountSettingsWindow();

        await vi.runAllTimersAsync();
        await flushPromises();

        const directions = [
            ['north', 'North'],
            ['north-east', 'NorthEast'],
            ['east', 'East'],
            ['south-east', 'SouthEast'],
            ['south', 'South'],
            ['south-west', 'SouthWest'],
            ['west', 'West'],
            ['north-west', 'NorthWest'],
        ] as const;

        expect(wrapper.findAll('[data-testid^="settings-resize-handle-"]')).toHaveLength(
            directions.length
        );

        for (const [edge, direction] of directions) {
            wrapper
                .get(`[data-testid="settings-resize-handle-${edge}"]`)
                .element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
            await flushPromises();

            expect(windowApiMock.currentWindow.startResizeDragging).toHaveBeenLastCalledWith(
                direction
            );
        }
    });

    it('user does not add an artificial delay before showing settings', async () => {
        const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
        const wrapper = mountSettingsWindow();
        await flushPromises();

        expect(setTimeoutSpy.mock.calls.some(([, delay]) => delay === 180)).toBe(false);
        expect(wrapper.get('[data-testid="settings-shell-frame"]').classes()).not.toContain(
            'opacity-0'
        );

        wrapper.unmount();
    });

    it('user sees the shell card while each section is still resolving', async () => {
        const wrapper = mountSettingsWindow('<div><slot name="fallback" /></div>');

        await vi.runAllTimersAsync();
        await flushPromises();

        const nav = wrapper.findComponent({ name: 'NavigationSidebar' });
        const loadingState = () => wrapper.get('loading-state-stub');

        expect(loadingState().attributes('variant')).toBe('brand');
        expect(loadingState().attributes('fill')).toBe('min');
        expect(loadingState().attributes('message')).toBeUndefined();

        nav.vm.$emit('navigate', 'shortcuts');
        await flushPromises();
        expect(loadingState().attributes('message')).toBeUndefined();
        expect(loadingState().attributes('variant')).toBe('brand');

        nav.vm.$emit('navigate', 'ai-services');
        await flushPromises();
        expect(loadingState().attributes('variant')).toBe('brand');

        nav.vm.$emit('navigate', 'built-in-tools');
        await flushPromises();
        expect(loadingState().attributes('variant')).toBe('brand');

        nav.vm.$emit('navigate', 'mcp-tools');
        await flushPromises();
        expect(loadingState().attributes('variant')).toBe('brand');

        nav.vm.$emit('navigate', 'data-management');
        await flushPromises();
        expect(loadingState().attributes('variant')).toBe('brand');
    });

    it('user switches between the ready section views inside the shared shell card', async () => {
        const wrapper = mountSettingsWindow();

        await vi.runAllTimersAsync();
        await flushPromises();

        const nav = wrapper.findComponent({ name: 'NavigationSidebar' });

        expect(wrapper.findComponent({ name: 'GeneralView' }).exists()).toBe(true);

        nav.vm.$emit('navigate', 'shortcuts');
        await flushPromises();
        expect(wrapper.find('shortcuts-view-stub').exists()).toBe(true);

        nav.vm.$emit('navigate', 'ai-services');
        await flushPromises();
        expect(wrapper.find('ai-services-view-stub').exists()).toBe(true);

        nav.vm.$emit('navigate', 'built-in-tools');
        await flushPromises();
        expect(wrapper.find('built-in-tools-view-stub').exists()).toBe(true);

        nav.vm.$emit('navigate', 'mcp-tools');
        await flushPromises();
        expect(wrapper.find('mcp-tools-view-stub').exists()).toBe(true);

        nav.vm.$emit('navigate', 'data-management');
        await flushPromises();
        expect(wrapper.find('data-management-view-stub').exists()).toBe(true);
    });

    it('user keeps a model filter typed in a section after visiting another section', async () => {
        const wrapper = mount(SettingsWindowView, {
            global: { stubs: { NavigationSidebar: navigationSidebarStub } },
        });
        await flushPromises();
        const nav = wrapper.findComponent({ name: 'NavigationSidebar' });

        nav.vm.$emit('navigate', 'ai-services');
        await flushPromises();
        await wrapper.get('[data-testid="ai-services-model-filter"]').setValue('gpt');

        for (const section of ['built-in-tools', 'general', 'ai-services']) {
            nav.vm.$emit('navigate', section);
            await flushPromises();
        }

        expect(
            (wrapper.get('[data-testid="ai-services-model-filter"]').element as HTMLInputElement)
                .value
        ).toBe('gpt');
        wrapper.unmount();
    });

    it('user returning to a section restores its position after async content resolves', async () => {
        const wrapper = mountSettingsWindow();
        await flushPromises();
        const viewport = wrapper.get('.settings-scrollbar').element as HTMLElement;
        let ready = true;
        Object.defineProperty(viewport, 'scrollHeight', { get: () => (ready ? 1200 : 100) });
        Object.defineProperty(viewport, 'clientHeight', { value: 100 });
        viewport.scrollTop = 350;
        const nav = wrapper.findComponent({ name: 'NavigationSidebar' });
        const suspense = wrapper.findComponent({ name: 'SuspenseStub' });
        nav.vm.$emit('navigate', 'shortcuts');
        await flushPromises();
        suspense.vm.$emit('resolve');
        await flushPromises();
        expect(viewport.scrollTop).toBe(0);

        ready = false;
        nav.vm.$emit('navigate', 'general');
        await flushPromises();
        ready = true;
        suspense.vm.$emit('resolve');
        await flushPromises();
        expect(viewport.scrollTop).toBe(350);
        wrapper.unmount();
    });

    it('user scrolls to the update section when the sidebar version is clicked', async () => {
        const scrollIntoView = vi.fn();
        const querySelectorSpy = vi.spyOn(document, 'querySelector').mockReturnValue({
            scrollIntoView,
        } as unknown as Element);
        try {
            const wrapper = mountSettingsWindow();

            await vi.runAllTimersAsync();
            await flushPromises();

            wrapper
                .findComponent({ name: 'NavigationSidebar' })
                .vm.$emit('show-update-settings', { checkAndOpen: true });
            await flushPromises();
            await vi.runOnlyPendingTimersAsync();

            expect(scrollIntoView).toHaveBeenCalledWith({
                block: 'start',
                behavior: 'smooth',
            });
        } finally {
            querySelectorSpy.mockRestore();
        }
    });

    it('user navigates and scrolls immediately while the version-badge check is pending', async () => {
        let finishCheck!: () => void;
        updateServiceMock.checkAndOpenUpdates.mockReturnValueOnce(
            new Promise<void>((resolve) => {
                finishCheck = resolve;
            })
        );
        const scrollIntoView = vi.fn();
        const querySelectorSpy = vi.spyOn(document, 'querySelector').mockReturnValue({
            scrollIntoView,
        } as unknown as Element);
        const wrapper = mount(SettingsWindowView, {
            global: { stubs: { NavigationSidebar: navigationSidebarStub } },
        });

        try {
            await flushPromises();
            const sidebar = wrapper.findComponent({ name: 'NavigationSidebar' });
            sidebar.vm.$emit('navigate', 'shortcuts');
            await flushPromises();

            sidebar.vm.$emit('show-update-settings', { checkAndOpen: true });
            await flushPromises();
            await vi.runOnlyPendingTimersAsync();

            expect(wrapper.findComponent({ name: 'GeneralView' }).exists()).toBe(true);
            expect(updateServiceMock.checkAndOpenUpdates).toHaveBeenCalledTimes(1);
            expect(scrollIntoView).toHaveBeenCalledWith({
                block: 'start',
                behavior: 'smooth',
            });
        } finally {
            finishCheck();
            await flushPromises();
            wrapper.unmount();
            querySelectorSpy.mockRestore();
        }
    });

    it('user opens update details when a system notification targets an existing settings window', async () => {
        const scrollIntoView = vi.fn();
        const querySelectorSpy = vi.spyOn(document, 'querySelector').mockReturnValue({
            scrollIntoView,
        } as unknown as Element);
        const wrapper = mount(SettingsWindowView, {
            global: { stubs: { NavigationSidebar: navigationSidebarStub } },
        });

        try {
            await flushPromises();
            wrapper.findComponent({ name: 'NavigationSidebar' }).vm.$emit('navigate', 'shortcuts');
            await flushPromises();

            await emit(AppEvent.SETTINGS_SHOW_UPDATES, null);
            await flushPromises();
            await vi.runOnlyPendingTimersAsync();

            expect(wrapper.findComponent({ name: 'GeneralView' }).exists()).toBe(true);
            expect(updateServiceMock.checkAndOpenUpdates).toHaveBeenCalledTimes(1);
            expect(scrollIntoView).toHaveBeenCalledWith({
                block: 'start',
                behavior: 'smooth',
            });
        } finally {
            wrapper.unmount();
            querySelectorSpy.mockRestore();
        }
    });

    it('user opens update details when a system notification creates the settings window', async () => {
        const originalUrl = window.location.href;
        window.history.replaceState(null, '', '#/settings?section=updates');
        const scrollIntoView = vi.fn();
        const querySelectorSpy = vi.spyOn(document, 'querySelector').mockReturnValue({
            scrollIntoView,
        } as unknown as Element);
        const wrapper = mount(SettingsWindowView, {
            global: { stubs: { NavigationSidebar: navigationSidebarStub } },
        });

        try {
            await flushPromises();
            await vi.runOnlyPendingTimersAsync();

            expect(updateServiceMock.checkAndOpenUpdates).toHaveBeenCalledTimes(1);
            expect(scrollIntoView).toHaveBeenCalledWith({
                block: 'start',
                behavior: 'smooth',
            });
        } finally {
            wrapper.unmount();
            querySelectorSpy.mockRestore();
            window.history.replaceState(null, '', originalUrl);
        }
    });

    it('user opens the updates section before the lazy General view resolves then scrolls once it appears', async () => {
        const originalUrl = window.location.href;
        window.history.replaceState(null, '', '#/settings?section=updates');
        const scrollIntoView = vi.fn();
        const originalScrollIntoView = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = scrollIntoView;
        const resolved = ref(false);
        const wrapper = mount(SettingsWindowView, {
            attachTo: document.body,
            global: {
                stubs: {
                    NavigationSidebar: navigationSidebarStub,
                    Suspense: {
                        name: 'SuspenseStub',
                        emits: ['resolve'],
                        setup(
                            _: unknown,
                            {
                                slots,
                            }: {
                                slots: Record<string, (() => VNodeChild) | undefined>;
                            }
                        ) {
                            return () =>
                                resolved.value
                                    ? h('div', [slots.default?.()])
                                    : h('div', [slots.fallback?.()]);
                        },
                    },
                },
            },
        });

        try {
            await flushPromises();
            await vi.runOnlyPendingTimersAsync();
            expect(scrollIntoView).not.toHaveBeenCalled();

            resolved.value = true;
            await flushPromises();
            expect(wrapper.find('[data-settings-update-section="true"]').exists()).toBe(true);
            wrapper.findComponent({ name: 'SuspenseStub' }).vm.$emit('resolve');
            await flushPromises();

            expect(scrollIntoView).toHaveBeenCalledWith({
                block: 'start',
                behavior: 'smooth',
            });
            expect(scrollIntoView.mock.contexts[scrollIntoView.mock.contexts.length - 1]).toBe(
                wrapper.get('[data-settings-update-section="true"]').element
            );
        } finally {
            wrapper.unmount();
            Element.prototype.scrollIntoView = originalScrollIntoView;
            window.history.replaceState(null, '', originalUrl);
        }
    });

    it('user leaves the updates section before General resolves then does not scroll back on return', async () => {
        const originalUrl = window.location.href;
        window.history.replaceState(null, '', '#/settings?section=updates');
        const scrollIntoView = vi.fn();
        const originalScrollIntoView = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = scrollIntoView;
        const wrapper = mount(SettingsWindowView, {
            attachTo: document.body,
            global: {
                stubs: {
                    NavigationSidebar: navigationSidebarStub,
                    Suspense: {
                        name: 'SuspenseStub',
                        emits: ['resolve'],
                        template: '<div><slot /></div>',
                    },
                },
            },
        });

        try {
            await flushPromises();
            await vi.runOnlyPendingTimersAsync();
            scrollIntoView.mockClear();

            const sidebar = wrapper.findComponent({ name: 'NavigationSidebar' });
            sidebar.vm.$emit('navigate', 'shortcuts');
            await flushPromises();
            sidebar.vm.$emit('navigate', 'general');
            await flushPromises();
            wrapper.findComponent({ name: 'SuspenseStub' }).vm.$emit('resolve');
            await flushPromises();
            await vi.runOnlyPendingTimersAsync();

            expect(scrollIntoView).not.toHaveBeenCalled();
        } finally {
            wrapper.unmount();
            Element.prototype.scrollIntoView = originalScrollIntoView;
            window.history.replaceState(null, '', originalUrl);
        }
    });

    it('user waits for a first-load lazy section before scrolling to its search result', async () => {
        const scrollIntoView = vi.fn();
        const originalScrollIntoView = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = scrollIntoView;
        const wrapper = mount(SettingsWindowView, {
            attachTo: document.body,
            global: { stubs: { NavigationSidebar: navigationSidebarStub } },
        });

        try {
            wrapper.findComponent({ name: 'NavigationSidebar' }).vm.$emit('search-select', {
                id: 'shortcuts:activation-shortcut',
                section: 'shortcuts',
                targetId: 'activation-shortcut',
            });
            await flushPromises();

            expect(
                wrapper.find('[data-settings-search-target="activation-shortcut"]').exists()
            ).toBe(true);
            expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' });
            expect(scrollIntoView.mock.contexts[scrollIntoView.mock.contexts.length - 1]).toBe(
                wrapper.get('[data-settings-search-target="activation-shortcut"]').element
            );
        } finally {
            wrapper.unmount();
            Element.prototype.scrollIntoView = originalScrollIntoView;
        }
    });

    it('user waits for a model target rendered after the section resolves', async () => {
        const scrollIntoView = vi.fn();
        const originalScrollIntoView = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = scrollIntoView;
        const wrapper = mount(SettingsWindowView, {
            attachTo: document.body,
            global: { stubs: { NavigationSidebar: navigationSidebarStub } },
        });

        try {
            wrapper.findComponent({ name: 'NavigationSidebar' }).vm.$emit('search-select', {
                id: 'ai-services:models',
                section: 'ai-services',
                targetId: 'models',
            });
            await flushPromises();
            expect(wrapper.find('[data-settings-search-target="models"]').exists()).toBe(false);
            expect(scrollIntoView).not.toHaveBeenCalled();

            sectionMountMocks.revealAiServicesTarget?.();
            await flushPromises();
            expect(scrollIntoView).toHaveBeenCalledOnce();
            expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' });
            expect(scrollIntoView.mock.contexts[0]).toBe(
                wrapper.get('[data-settings-search-target="models"]').element
            );
        } finally {
            wrapper.unmount();
            Element.prototype.scrollIntoView = originalScrollIntoView;
        }
    });

    it('user falls back to the section top when its search target never appears', async () => {
        const scrollIntoView = vi.fn();
        const originalScrollIntoView = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = scrollIntoView;
        const wrapper = mount(SettingsWindowView, {
            attachTo: document.body,
            global: { stubs: { NavigationSidebar: navigationSidebarStub } },
        });

        try {
            wrapper.findComponent({ name: 'NavigationSidebar' }).vm.$emit('search-select', {
                id: 'ai-services:models',
                section: 'ai-services',
                targetId: 'models',
            });
            await flushPromises();
            expect(scrollIntoView).not.toHaveBeenCalled();

            await vi.advanceTimersByTimeAsync(5000);
            expect(scrollIntoView).toHaveBeenCalledOnce();
            expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'smooth' });

            sectionMountMocks.revealAiServicesTarget?.();
            await flushPromises();
            expect(scrollIntoView).toHaveBeenCalledOnce();
        } finally {
            wrapper.unmount();
            Element.prototype.scrollIntoView = originalScrollIntoView;
        }
    });

    it('user cancels pending search scrolling after navigating to another section', async () => {
        const scrollIntoView = vi.fn();
        const originalScrollIntoView = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = scrollIntoView;
        const wrapper = mount(SettingsWindowView, {
            attachTo: document.body,
            global: { stubs: { NavigationSidebar: navigationSidebarStub } },
        });

        try {
            const sidebar = wrapper.findComponent({ name: 'NavigationSidebar' });
            sidebar.vm.$emit('search-select', {
                id: 'ai-services:models',
                section: 'ai-services',
                targetId: 'models',
            });
            await flushPromises();
            sidebar.vm.$emit('navigate', 'general');
            await flushPromises();

            sectionMountMocks.revealAiServicesTarget?.();
            await flushPromises();
            await vi.advanceTimersByTimeAsync(5000);
            expect(scrollIntoView).not.toHaveBeenCalled();
        } finally {
            wrapper.unmount();
            Element.prototype.scrollIntoView = originalScrollIntoView;
        }
    });

    it('user scrolls to the update section when the general page update badge is clicked', async () => {
        const scrollIntoView = vi.fn();
        const querySelectorSpy = vi.spyOn(document, 'querySelector').mockReturnValue({
            scrollIntoView,
        } as unknown as Element);
        const wrapper = mount(SettingsWindowView, {
            global: { stubs: { NavigationSidebar: navigationSidebarStub } },
        });

        try {
            await flushPromises();
            wrapper.findComponent({ name: 'GeneralView' }).vm.$emit('show-update-settings');
            await flushPromises();
            await vi.runOnlyPendingTimersAsync();

            expect(scrollIntoView).toHaveBeenCalledWith({
                block: 'start',
                behavior: 'smooth',
            });
        } finally {
            wrapper.unmount();
            querySelectorSpy.mockRestore();
        }
    });
});

beforePresentation(async () => {
    (await createTestWindowPresentation('settings')).install();
});
