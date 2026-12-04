<template>
    <div
        ref="panelElement"
        data-testid="result-panel"
        data-slot="result-panel"
        class="flex min-h-0 w-full flex-col justify-end overflow-hidden font-serif"
        :class="
            floating ? (joined ? 'composer-panel py-2' : 'floating-card py-2') : 'flex-1 pt-2.5'
        "
        :style="{
            height:
                height === undefined
                    ? undefined
                    : floating
                      ? `${height}px`
                      : `calc(${height}px - var(--spacing) * 1.5)`,
            maxHeight:
                maxHeight === undefined
                    ? undefined
                    : floating
                      ? `${maxHeight}px`
                      : `calc(${maxHeight}px - var(--spacing) * 1.5)`,
        }"
        @mousedown="handleMouseDown"
        @click.self="emit('blankClick')"
    >
        <div
            class="flex min-h-0 w-full"
            :style="{
                height:
                    fittedViewportHeight === undefined ? undefined : `${fittedViewportHeight}px`,
            }"
        >
            <div
                :id="listId"
                :ref="assignViewport"
                data-slot="result-panel-viewport"
                data-scrollbar="hidden"
                :data-scroll-fade="floating ? '' : undefined"
                :role="listId ? 'listbox' : undefined"
                :aria-label="listLabel"
                :aria-busy="state?.kind === 'loading' || busy"
                :aria-hidden="previewExpanded || undefined"
                :inert="previewExpanded || undefined"
                class="flex min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain"
                :class="[
                    floating ? 'w-full px-2' : 'mx-1 rounded-card bg-search-surface p-2',
                    layout === 'grid' ? 'items-start' : 'flex-col',
                    viewportHeight === undefined ? 'max-h-80 flex-none' : '',
                    previewExpanded ? 'invisible' : '',
                ]"
                :style="{
                    ...(floating ? scrollFadeStyle : {}),
                    height:
                        fittedViewportHeight === undefined
                            ? undefined
                            : `${fittedViewportHeight}px`,
                    maxHeight: fittedViewportHeight === undefined ? undefined : '100%',
                    padding: previewExpanded
                        ? '0px'
                        : floating || viewportPadding === undefined
                          ? undefined
                          : `${viewportPadding}px`,
                }"
                @scroll.passive="emit('scroll', $event)"
                @wheel="handleWheel"
                @click.self="emit('blankClick')"
            >
                <EmptyState
                    v-if="state"
                    :type="state.kind === 'error' ? 'error' : 'empty'"
                    size="inline"
                    :title="state.message"
                    class="w-full"
                />
                <slot v-else />
            </div>
            <slot name="preview" />
        </div>
        <div
            v-if="!floating && (shortcuts.length || statusGroups.length || busy || $slots.actions)"
            ref="footerElement"
            data-slot="result-panel-footer"
            class="flex min-h-11 shrink-0 flex-wrap items-center gap-x-4 gap-y-2 bg-search-footer px-5 py-2"
        >
            <ResultShortcut v-for="shortcut in shortcuts" :key="shortcut.label" v-bind="shortcut" />
            <slot name="actions" />
            <div v-if="statusGroups.length || busy" class="ml-auto flex min-w-0 items-center gap-2">
                <span
                    v-if="busy"
                    aria-hidden="true"
                    class="inline-block h-3 w-3 shrink-0 animate-spin rounded-full border border-search-loading-border border-t-search-control"
                ></span>
                <div
                    v-if="statusGroups.length"
                    data-slot="result-panel-status"
                    class="flex min-w-0 items-center gap-3 text-xs leading-5 text-text-tertiary select-none"
                >
                    <span v-for="(group, index) in statusGroups" :key="index" class="truncate">
                        {{ group }}
                    </span>
                </div>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
    import { EmptyState } from '@components/ui/empty-state';
    import { useMotion } from '@composables/useMotion';
    import { useScrollFade } from '@composables/useScrollFade';
    import { animate } from 'motion-v';
    import type { ComponentPublicInstance } from 'vue';
    import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

    import {
        RESULT_COMPACT_MAX_ROWS,
        RESULT_SCROLL_FADE_SIZE,
        RESULT_VIEWPORT_PADDING,
    } from './layout';
    import { revealResultRange } from './navigation';
    import ResultShortcut from './ResultShortcut.vue';
    import type { ResultPanelShortcut, ResultPanelState } from './types';

    defineOptions({ name: 'UiResultPanel' });

    const BOUNDARY_BOUNCE_DISTANCE_PX = 5;

    const props = withDefaults(
        defineProps<{
            layout?: 'list' | 'grid';
            listId?: string;
            listLabel?: string;
            activeItemId?: string;
            state?: ResultPanelState | null;
            status?: string | readonly string[];
            shortcuts?: readonly ResultPanelShortcut[];
            busy?: boolean;
            preserveFocus?: boolean;
            floating?: boolean;
            joined?: boolean;
            height?: number;
            maxHeight?: number;
            viewportHeight?: number;
            viewportPadding?: number;
            rowHeight?: number;
            previewExpanded?: boolean;
        }>(),
        {
            layout: 'list',
            listId: undefined,
            listLabel: undefined,
            activeItemId: undefined,
            state: null,
            status: '',
            shortcuts: () => [],
            busy: false,
            preserveFocus: false,
            floating: false,
            joined: false,
            height: undefined,
            maxHeight: undefined,
            viewportHeight: undefined,
            viewportPadding: undefined,
            rowHeight: undefined,
            previewExpanded: false,
        }
    );

    const emit = defineEmits<{
        blankClick: [];
        scroll: [event: Event];
        wheel: [event: WheelEvent];
        viewportChange: [element: HTMLElement | null];
        contentResize: [];
    }>();
    const panelElement = ref<HTMLElement | null>(null);
    const footerElement = ref<HTMLElement | null>(null);
    const viewport = ref<HTMLElement | null>(null);
    const { reducedMotion } = useMotion();
    let boundaryBounce: ReturnType<typeof animate> | null = null;
    const { scrollFadeStyle } = useScrollFade(
        computed(() => (props.floating ? viewport.value : null)),
        RESULT_SCROLL_FADE_SIZE
    );
    const fittedViewportHeight = computed(() => {
        if (!props.floating || !props.rowHeight || props.viewportHeight === undefined)
            return props.viewportHeight;
        // Keep vertical insets outside the scroller so the next row cannot peek into them.
        const available = Math.min(
            props.viewportHeight - RESULT_VIEWPORT_PADDING * 2,
            props.rowHeight * RESULT_COMPACT_MAX_ROWS,
            (props.maxHeight ?? Infinity) - RESULT_VIEWPORT_PADDING * 2 - 1
        );
        return Math.max(0, Math.floor(available / props.rowHeight) * props.rowHeight);
    });
    const statusGroups = computed(() =>
        typeof props.status === 'string' ? (props.status ? [props.status] : []) : props.status
    );

    function assignViewport(element: Element | ComponentPublicInstance | null) {
        viewport.value = element instanceof HTMLElement ? element : null;
        emit('viewportChange', viewport.value);
    }

    function handleMouseDown(event: MouseEvent) {
        if (!props.preserveFocus) return;
        if (
            event.target instanceof Element &&
            event.target.closest('[data-slot="result-panel-preview"]')
        )
            return;
        event.preventDefault();
        event.stopPropagation();
    }

    function stopBoundaryBounce(resetTransform = true) {
        boundaryBounce?.stop();
        boundaryBounce = null;
        const element = viewport.value;
        if (!element || !resetTransform) return;
        element.style.removeProperty('transform');
        delete element.dataset.boundaryBounce;
    }

    function bounceAtBoundary(direction: -1 | 1) {
        const element = viewport.value;
        if (!element || reducedMotion.value) return;

        stopBoundaryBounce();
        const distance = direction * BOUNDARY_BOUNCE_DISTANCE_PX;
        element.dataset.boundaryBounce = direction < 0 ? 'end' : 'start';
        element.style.transform = `translateX(${distance}px)`;
        boundaryBounce = animate(distance, 0, {
            type: 'spring',
            stiffness: 520,
            damping: 32,
            mass: 0.55,
            onUpdate: (value) => {
                element.style.transform = `translateX(${value}px)`;
            },
            onComplete: () => {
                boundaryBounce = null;
                element.style.removeProperty('transform');
                delete element.dataset.boundaryBounce;
            },
        });
    }

    function handleWheel(event: WheelEvent) {
        emit('wheel', event);
        if (
            event.defaultPrevented ||
            event.ctrlKey ||
            event.deltaY === 0 ||
            Math.abs(event.deltaX) > Math.abs(event.deltaY)
        ) {
            return;
        }

        const element = viewport.value;
        if (!element) return;
        const maxScrollTop = Math.max(0, element.scrollHeight - element.clientHeight);
        const atStart = element.scrollTop <= 0.5;
        const atEnd = element.scrollTop >= maxScrollTop - 0.5;
        if ((event.deltaY < 0 && atStart) || (event.deltaY > 0 && atEnd)) {
            event.preventDefault();
            bounceAtBoundary(event.deltaY > 0 ? -1 : 1);
        }
    }

    function getChromeHeight(): number {
        const panel = panelElement.value;
        if (!panel) return 0;
        const style = getComputedStyle(panel);
        const chrome = [
            style.paddingTop,
            style.paddingBottom,
            style.borderTopWidth,
            style.borderBottomWidth,
            style.marginTop,
            style.marginBottom,
        ].reduce((total, value) => total + (Number.parseFloat(value) || 0), 0);
        return chrome + (footerElement.value?.getBoundingClientRect().height ?? 0);
    }

    function getContentHeight(): number {
        return Math.min(
            props.maxHeight ?? Infinity,
            (fittedViewportHeight.value ?? viewport.value?.scrollHeight ?? 0) + getChromeHeight()
        );
    }

    watch(
        [
            () => props.viewportHeight,
            () => props.state,
            () => props.floating,
            () => props.previewExpanded,
            () => props.shortcuts,
            statusGroups,
        ],
        () => emit('contentResize'),
        { flush: 'post' }
    );
    onMounted(() => emit('contentResize'));
    defineExpose({ getContentHeight, getChromeHeight });

    function revealActiveItem(container = viewport.value, id = props.activeItemId) {
        const element = id ? container?.ownerDocument.getElementById(id) : null;
        if (!element || !container?.contains(element)) return;
        const row = element.getBoundingClientRect();
        const top = row.top - container.getBoundingClientRect().top + container.scrollTop;
        const padding = Number.parseFloat(getComputedStyle(container).paddingTop) || 0;
        revealResultRange(container, top, top + row.height, padding);
    }

    watch(
        () => props.activeItemId,
        () => revealActiveItem(),
        { flush: 'post' }
    );
    const viewportResizeObserver =
        typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => revealActiveItem());
    watch(
        viewport,
        (container) => {
            viewportResizeObserver?.disconnect();
            if (!container) return;
            viewportResizeObserver?.observe(container);
            revealActiveItem(container);
        },
        { flush: 'post', immediate: true }
    );
    onBeforeUnmount(() => {
        viewportResizeObserver?.disconnect();
        stopBoundaryBounce(false);
    });
</script>
