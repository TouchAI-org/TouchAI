<script setup lang="ts">
    import { Tooltip, TooltipContent, TooltipTrigger } from '@components/ui/tooltip';
    import { useMotion } from '@composables/useMotion';
    import { motion } from 'motion-v';
    import {
        computed,
        nextTick,
        onBeforeUnmount,
        onMounted,
        ref,
        type StyleValue,
        watch,
    } from 'vue';

    import { cn } from '@/lib/utils';

    import { type RailRange, resolveRailItemAtOffset } from './railRange';
    import type {
        MessageScrollerItem,
        MessageScrollerScrollBehavior,
        MessageScrollerScrollOptions,
        MessageScrollerState,
    } from './types';

    defineOptions({
        name: 'UiMessageScroller',
    });

    const PREVIEW_TITLE_LENGTH = 56;
    const PREVIEW_DESCRIPTION_LENGTH = 88;
    const END_TOLERANCE = 5;
    const PROGRAMMATIC_SCROLL_SETTLE_MS = 320;
    const USER_SCROLL_INTENT_MS = 250;
    const RAIL_ITEM_SIZE = 14;
    const RAIL_VERTICAL_PADDING = 8;
    const RAIL_WAVE_SCALES = [1.5, 1.28, 1.12, 1.02] as const;
    const RAIL_WAVE_STEP_DELAY = 0.012;

    interface Props {
        items?: MessageScrollerItem[];
        followOutput?: boolean;
        followThreshold?: number;
        preserveScrollPosition?: boolean;
        smooth?: boolean;
        label: string;
        navigationLabel: string;
        emptyLabel: string;
        busy?: boolean;
        navigation?: 'rail';
        scrollbar?: 'auto' | 'hidden';
        viewportClass?: string;
        contentClass?: string;
        viewportStyle?: StyleValue;
        itemScrollTarget?: (id: string, options: MessageScrollerScrollOptions) => boolean;
        itemRanges?: (id: string) => RailRange | null;
        railInsetTop?: number;
    }

    const props = withDefaults(defineProps<Props>(), {
        items: () => [],
        followOutput: true,
        followThreshold: 56,
        preserveScrollPosition: false,
        smooth: true,
        busy: false,
        navigation: undefined,
        scrollbar: 'auto',
        viewportClass: '',
        contentClass: '',
        viewportStyle: undefined,
        itemScrollTarget: undefined,
        itemRanges: undefined,
        railInsetTop: 12,
    });

    const emit = defineEmits<{
        followChange: [following: boolean];
        itemSelect: [item: MessageScrollerItem];
        stateChange: [state: MessageScrollerState];
        contentResize: [height: number];
        viewportResize: [clientHeight: number];
    }>();

    const viewport = ref<HTMLElement | null>(null);
    const content = ref<HTMLElement | null>(null);
    const footer = ref<HTMLElement | null>(null);
    const rail = ref<HTMLElement | null>(null);
    const railHeight = ref(0);
    const overflowing = ref(false);
    const following = ref(props.followOutput);
    const activeItemId = ref(props.items[0]?.id ?? '');
    const visibleItemIds = ref<Set<string>>(new Set());
    const hoveredItemId = ref<string | null>(null);
    const pinnedItemId = ref<string | null>(null);
    const focusedItemId = ref<string | null>(null);

    const { reducedMotion, duration, transitions } = useMotion();

    function normaliseText(text: string): string {
        return text.replace(/\s+/g, ' ').trim();
    }

    function splitText(text: string, limit: number) {
        const normalised = normaliseText(text);
        if (normalised.length <= limit) {
            return { label: normalised, remainder: '' };
        }

        const excerpt = normalised.slice(0, limit);
        const boundary = excerpt.lastIndexOf(' ');
        const end = boundary > limit * 0.65 ? boundary : limit;
        return {
            label: `${normalised.slice(0, end).trim()}...`,
            remainder: normalised.slice(end).trim(),
        };
    }

    function truncateText(text: string, limit: number): string {
        return splitText(text, limit).label;
    }

    const displayItems = computed(() =>
        props.items.map((item) => {
            const preview = splitText(item.label || props.emptyLabel, PREVIEW_TITLE_LENGTH);
            const description = item.description
                ? truncateText(item.description, PREVIEW_DESCRIPTION_LENGTH)
                : preview.remainder
                  ? truncateText(preview.remainder, PREVIEW_DESCRIPTION_LENGTH)
                  : undefined;

            return {
                ...item,
                label: preview.label,
                description,
            };
        })
    );

    const displayedItemId = computed(
        () => hoveredItemId.value ?? pinnedItemId.value ?? focusedItemId.value
    );

    const displayedItem = computed(
        () => displayItems.value.find((item) => item.id === displayedItemId.value) ?? null
    );

    const displayedItemIndex = computed(() =>
        displayItems.value.findIndex((item) => item.id === displayedItemId.value)
    );

    const railVisible = computed(
        () => props.navigation === 'rail' && overflowing.value && displayItems.value.length > 1
    );

    const railItemSize = computed(() => {
        const count = displayItems.value.length;
        const availableHeight = Math.max(0, railHeight.value - RAIL_VERTICAL_PADDING);
        if (count === 0 || availableHeight === 0) return RAIL_ITEM_SIZE;
        return Math.min(RAIL_ITEM_SIZE, availableHeight / count);
    });

    const railStyle = computed(() => ({
        gridTemplateRows: `repeat(${displayItems.value.length}, ${railItemSize.value}px)`,
        top: `${props.railInsetTop}px`,
    }));

    const previewAnchor = computed(
        () =>
            rail.value?.querySelectorAll<HTMLElement>('[data-slot="message-scroller-rail-item"]')[
                displayedItemIndex.value
            ]
    );

    function dismissPreview() {
        hoveredItemId.value = null;
        pinnedItemId.value = null;
        focusedItemId.value = null;
    }

    function railTickDistance(index: number): number {
        if (displayedItemIndex.value < 0) return Number.POSITIVE_INFINITY;
        return Math.abs(index - displayedItemIndex.value);
    }

    function railTickScale(index: number): number {
        return RAIL_WAVE_SCALES[railTickDistance(index)] ?? 1;
    }

    function railTickTransition(index: number) {
        const distance = railTickDistance(index);
        return {
            ...transitions.value.quick,
            delay:
                reducedMotion.value || !Number.isFinite(distance)
                    ? 0
                    : duration(distance * RAIL_WAVE_STEP_DELAY * 1000) / 1000,
        };
    }

    const viewportClasses = computed(() =>
        cn(
            'h-full overflow-y-auto overscroll-contain outline-none',
            props.viewportClass,
            props.navigation === 'rail' ? 'pr-12' : ''
        )
    );

    const contentClasses = computed(() => cn('min-h-full', props.contentClass));

    let resizeObserver: ResizeObserver | null = null;
    let programmaticScroll = false;
    let programmaticScrollTimer: ReturnType<typeof setTimeout> | null = null;
    let measureFrame: number | null = null;
    let measureUpdatesFollowing = false;
    let measureFollowsOutput = false;
    let lastEmittedState = '';
    let lastContentHeight = -1;
    let measuredState: MessageScrollerState | null = null;
    let lastObservedScrollTop: number | null = null;
    let userScrollRevision = 0;
    let touchStartScrollTop = 0;
    let touchOwnsNestedScroll = false;
    let scrollIntentUntil = 0;
    let wheelScrollTarget: number | null = null;
    let wheelScrollPending = false;
    let wheelScrollStartTop: number | null = null;
    let wheelScrollRequestedMove = false;

    type FrameCallback = (timestamp: number) => void;

    function requestFrame(callback: FrameCallback): number {
        if (typeof requestAnimationFrame === 'function') {
            return requestAnimationFrame(callback);
        }
        return window.setTimeout(() => callback(Date.now()), 0);
    }

    function cancelFrame(frame: number): void {
        if (typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(frame);
            return;
        }
        window.clearTimeout(frame);
    }

    function readState(updateFollowing = false): MessageScrollerState {
        const element = viewport.value;
        if (!element) {
            return {
                atEnd: true,
                overflowing: false,
                following: following.value,
                scrollTop: 0,
                scrollHeight: 0,
                clientHeight: 0,
                userScrollRevision,
            };
        }

        const { scrollHeight, scrollTop, clientHeight } = element;
        const distance = Math.max(0, scrollHeight - scrollTop - clientHeight);
        // Resuming follow only at the true end keeps a small upward wheel from
        // being undone by the scroll event that follows it.
        const nextFollowing = following.value
            ? distance <= props.followThreshold
            : distance <= END_TOLERANCE;

        if (updateFollowing) {
            setFollowing(nextFollowing);
        }

        const nextState: MessageScrollerState = {
            atEnd: distance <= END_TOLERANCE,
            overflowing: scrollHeight > clientHeight + 1,
            following: following.value,
            scrollTop,
            scrollHeight,
            clientHeight,
            userScrollRevision,
        };

        overflowing.value = nextState.overflowing;
        return nextState;
    }

    function setFollowing(next: boolean): void {
        const shouldFollow = props.followOutput && next;
        if (shouldFollow) {
            wheelScrollTarget = null;
            wheelScrollPending = false;
            wheelScrollStartTop = null;
            wheelScrollRequestedMove = false;
        }
        if (!shouldFollow) measureUpdatesFollowing = false;
        if (following.value === shouldFollow) return;
        following.value = shouldFollow;
        emit('followChange', shouldFollow);
    }

    function emitState(state: MessageScrollerState): void {
        const key = [
            state.atEnd,
            state.overflowing,
            state.following,
            state.scrollTop,
            state.scrollHeight,
            state.clientHeight,
            state.userScrollRevision,
        ].join(':');
        if (key === lastEmittedState) return;
        lastEmittedState = key;
        emit('stateChange', state);
    }

    function escapedId(id: string): string {
        return typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(id) : id;
    }

    function findItemElement(id: string): HTMLElement | null {
        return (
            content.value?.querySelector<HTMLElement>(
                `[data-message-scroller-item="${escapedId(id)}"]`
            ) ?? null
        );
    }

    function sameIds(left: Set<string>, right: Set<string>): boolean {
        if (left.size !== right.size) return false;
        return [...left].every((id) => right.has(id));
    }

    function updateActiveItem(state: MessageScrollerState): void {
        const element = viewport.value;
        if (!element || !railVisible.value) {
            activeItemId.value = displayItems.value[0]?.id ?? '';
            visibleItemIds.value = new Set();
            return;
        }

        const viewportRect = element.getBoundingClientRect();
        const viewportBottom =
            viewportRect.height > 0 ? viewportRect.bottom : viewportRect.top + state.clientHeight;
        const viewportCenter = viewportRect.top + viewportRect.height / 2;
        const rangeFor = (id: string): RailRange | null => {
            const logicalRange = props.itemRanges?.(id);
            if (logicalRange) return logicalRange;
            const target = findItemElement(id);
            if (!target) return null;
            const rect = target.getBoundingClientRect();
            return {
                top: state.scrollTop + rect.top - viewportRect.top,
                bottom: state.scrollTop + rect.bottom - viewportRect.top,
            };
        };
        const nextIds = new Set<string>();

        for (const item of displayItems.value) {
            const range = rangeFor(item.id);
            if (!range) continue;
            if (
                range.bottom > state.scrollTop &&
                range.top < state.scrollTop + viewportBottom - viewportRect.top
            ) {
                nextIds.add(item.id);
            }
        }

        if (!sameIds(visibleItemIds.value, nextIds)) {
            visibleItemIds.value = nextIds;
        }
        const distance = state.scrollHeight - state.scrollTop - state.clientHeight;
        activeItemId.value =
            state.scrollTop <= props.followThreshold
                ? (displayItems.value[0]?.id ?? '')
                : distance <= props.followThreshold
                  ? (displayItems.value[displayItems.value.length - 1]?.id ?? '')
                  : (resolveRailItemAtOffset(
                        displayItems.value,
                        rangeFor,
                        state.scrollTop + viewportCenter - viewportRect.top
                    ) ?? '');
    }

    function measure(updateFollowing = false): void {
        const state = readState(updateFollowing);
        measuredState = state;
        lastObservedScrollTop = state.scrollTop;
        updateActiveItem(state);
        railHeight.value = rail.value?.clientHeight ?? 0;
        emitState(state);
        const height = getContentHeight();
        if (height !== lastContentHeight) {
            lastContentHeight = height;
            emit('contentResize', height);
        }
    }

    function getContentHeight(): number {
        if (!content.value || !viewport.value) return 0;
        const style = getComputedStyle(viewport.value);
        return (
            content.value.getBoundingClientRect().height +
            (footer.value?.getBoundingClientRect().height ?? 0) +
            (Number.parseFloat(style.paddingTop) || 0) +
            (Number.parseFloat(style.paddingBottom) || 0)
        );
    }

    function scheduleMeasure(updateFollowing = false, followOutput = false): void {
        measureUpdatesFollowing ||= updateFollowing;
        measureFollowsOutput ||= followOutput;
        if (measureFrame !== null) return;
        measureFrame = requestFrame(() => {
            measureFrame = null;
            const shouldUpdateFollowing = measureUpdatesFollowing;
            const shouldFollowOutput = measureFollowsOutput;
            measureUpdatesFollowing = false;
            measureFollowsOutput = false;
            // Publish the settled layout, so a resize cannot flash an "away from bottom" state.
            if (shouldFollowOutput && props.followOutput && following.value) {
                if (shouldUpdateFollowing) readState(true);
                if (following.value) scrollToEndIfNeeded(defaultFollowBehavior());
                measure(false);
            } else {
                measure(shouldUpdateFollowing);
            }
        });
    }

    function defaultFollowBehavior(): MessageScrollerScrollBehavior {
        return reducedMotion.value || !props.smooth ? 'auto' : 'smooth';
    }

    function clearWheelScrollAnchor(): void {
        wheelScrollTarget = null;
        wheelScrollPending = false;
        wheelScrollStartTop = null;
        wheelScrollRequestedMove = false;
        scrollIntentUntil = 0;
    }

    function scrollViewportTo(top: number, behavior: MessageScrollerScrollBehavior): void {
        const element = viewport.value;
        if (!element) return;

        clearWheelScrollAnchor();
        const maxTop = Math.max(0, element.scrollHeight - element.clientHeight);
        const boundedTop = Math.min(Math.max(0, top), maxTop);
        const effectiveBehavior = reducedMotion.value ? 'auto' : behavior;

        programmaticScroll = true;
        if (programmaticScrollTimer) clearTimeout(programmaticScrollTimer);

        try {
            if (typeof element.scrollTo === 'function') {
                element.scrollTo({ top: boundedTop, behavior: effectiveBehavior });
            } else {
                element.scrollTop = boundedTop;
            }
        } catch {
            element.scrollTop = boundedTop;
        }

        programmaticScrollTimer = setTimeout(
            () => {
                programmaticScroll = false;
                programmaticScrollTimer = null;
                scheduleMeasure();
            },
            effectiveBehavior === 'smooth' ? PROGRAMMATIC_SCROLL_SETTLE_MS : 0
        );
    }

    function scrollToEnd(behavior: MessageScrollerScrollBehavior = defaultFollowBehavior()): void {
        const element = viewport.value;
        if (!element) return;

        setFollowing(true);
        scrollViewportTo(element.scrollHeight, behavior);
    }

    function scrollToEndIfNeeded(
        behavior: MessageScrollerScrollBehavior = defaultFollowBehavior()
    ): void {
        const element = viewport.value;
        if (!element) return;

        const end = Math.max(0, element.scrollHeight - element.clientHeight);
        if (Math.abs(element.scrollTop - end) <= 1) {
            setFollowing(true);
            return;
        }
        scrollToEnd(behavior);
    }

    function scrollToItem(id: string, options: MessageScrollerScrollOptions = {}): boolean {
        if (props.itemScrollTarget?.(id, options)) {
            clearWheelScrollAnchor();
            lastObservedScrollTop = viewport.value?.scrollTop ?? lastObservedScrollTop;
            return true;
        }
        const element = viewport.value;
        const target = findItemElement(id);
        if (!element || !target) return false;

        const align = options.align ?? 'center';
        const offset = options.offset ?? 0;
        const behavior = options.behavior ?? defaultFollowBehavior();
        const viewportRect = element.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        let top = element.scrollTop + targetRect.top - viewportRect.top - offset;

        if (align === 'center') {
            top -= (element.clientHeight - targetRect.height) / 2;
        } else if (align === 'end') {
            top -= element.clientHeight - targetRect.height;
        }

        setFollowing(align === 'end');
        scrollViewportTo(top, behavior);
        return true;
    }

    function scrollBy(deltaY: number): void {
        const element = viewport.value;
        if (!element || deltaY === 0) return;
        clearWheelScrollAnchor();
        interruptProgrammaticScroll();
        const previousScrollTop = element.scrollTop;
        const wasAtEnd = readState().atEnd;
        element.scrollTop += deltaY;
        const moved = element.scrollTop !== previousScrollTop;
        if (moved) {
            userScrollRevision += 1;
            if (element.scrollTop < previousScrollTop) setFollowing(false);
        } else if (deltaY > 0 && wasAtEnd) {
            // A downward toolbar action can be a deliberate return to the live
            // edge even when the browser has no pixels left to move.
            userScrollRevision += 1;
            setFollowing(true);
        }
        lastObservedScrollTop = element.scrollTop;
        scheduleMeasure(deltaY > 0);
    }

    function isAtEnd(): boolean {
        return readState().atEnd;
    }

    function getState(): MessageScrollerState {
        return readState();
    }

    function focus(): void {
        viewport.value?.focus({ preventScroll: true });
    }

    function interruptProgrammaticScroll(): void {
        programmaticScroll = false;
        if (programmaticScrollTimer) {
            clearTimeout(programmaticScrollTimer);
            programmaticScrollTimer = null;
        }
    }

    function handleScroll(): void {
        const element = viewport.value;
        if (!element) return;
        // Virtualization and content growth also dispatch scroll. Only a position
        // change from an explicit gesture can revoke following.
        const layoutChanged =
            measuredState?.scrollHeight !== element.scrollHeight ||
            measuredState?.clientHeight !== element.clientHeight;
        const previousScrollTop = lastObservedScrollTop ?? element.scrollTop;
        const positionChanged = previousScrollTop !== element.scrollTop;
        const scrolledDown = element.scrollTop > previousScrollTop;
        const hasScrollIntent = Date.now() <= scrollIntentUntil;
        const preserveWheelDestination = Boolean(
            props.preserveScrollPosition &&
            !following.value &&
            !programmaticScroll &&
            positionChanged &&
            (!wheelScrollPending || layoutChanged) &&
            wheelScrollTarget !== null &&
            !readState().atEnd
        );
        const preserveReadingPosition = Boolean(
            props.preserveScrollPosition &&
            !following.value &&
            !programmaticScroll &&
            positionChanged &&
            !hasScrollIntent &&
            !readState().atEnd &&
            lastObservedScrollTop !== null
        );
        if (
            positionChanged &&
            hasScrollIntent &&
            !programmaticScroll &&
            (wheelScrollTarget === null || wheelScrollRequestedMove)
        ) {
            userScrollRevision += 1;
        }

        if (preserveWheelDestination && wheelScrollTarget !== null) {
            const maxScrollTop = Math.max(0, element.scrollHeight - element.clientHeight);
            element.scrollTop = Math.min(Math.max(0, wheelScrollTarget), maxScrollTop);
        } else if (preserveReadingPosition && lastObservedScrollTop !== null) {
            const maxScrollTop = Math.max(0, element.scrollHeight - element.clientHeight);
            element.scrollTop = Math.min(lastObservedScrollTop, maxScrollTop);
        }

        if (!programmaticScroll) {
            if (following.value) {
                // Virtualizers move the position to keep their anchor and collapsing
                // details resize the transcript. Neither is a user pause.
                if (positionChanged && !scrolledDown && hasScrollIntent) {
                    setFollowing(false);
                }
            } else if (scrolledDown) {
                // Returning to the live edge reads only the distance to the end, so
                // growth in the same frame must not swallow it.
                readState(true);
                // A drag that just reached the end must not make the next
                // virtualizer compensation look like another upward gesture.
                if (following.value) scrollIntentUntil = 0;
            }
        }
        const compensating = !programmaticScroll && positionChanged && !hasScrollIntent;
        const keepFollowing = following.value && (layoutChanged || compensating);
        if (keepFollowing && !programmaticScroll) scrollToEndIfNeeded('auto');
        lastObservedScrollTop = element.scrollTop;
        if (preserveWheelDestination) {
            // Retain the reading anchor for the whole stream; virtualizer
            // compensation can arrive after each resize notification.
            wheelScrollPending = false;
            wheelScrollRequestedMove = false;
            wheelScrollStartTop = element.scrollTop;
            scrollIntentUntil = 0;
        } else if (wheelScrollTarget !== null && wheelScrollPending && positionChanged) {
            // The first native scroll event records the browser's actual
            // destination before any later virtualizer adjustment.
            if (!layoutChanged) wheelScrollTarget = element.scrollTop;
            wheelScrollStartTop = element.scrollTop;
            wheelScrollPending = false;
            wheelScrollRequestedMove = false;
        } else if (positionChanged && hasScrollIntent && wheelScrollTarget === null) {
            scrollIntentUntil = 0;
        } else if (!hasScrollIntent) {
            scrollIntentUntil = 0;
        }
        scheduleMeasure(false, keepFollowing);
    }

    function markScrollIntent(): void {
        wheelScrollTarget = null;
        wheelScrollPending = false;
        wheelScrollStartTop = null;
        wheelScrollRequestedMove = false;
        scrollIntentUntil = Date.now() + USER_SCROLL_INTENT_MS;
    }

    function handleViewportPointerIntent(event: PointerEvent): void {
        if (event.buttons === 0) return;
        markScrollIntent();
        interruptProgrammaticScroll();
    }

    function nestedScrollportOwns(target: EventTarget | null, direction: -1 | 0 | 1): boolean {
        const viewportElement = viewport.value;
        let element = target instanceof Element ? target : null;

        while (element && element !== viewportElement) {
            if (element instanceof HTMLElement) {
                const overflowY = getComputedStyle(element).overflowY;
                if (/(auto|scroll)/.test(overflowY)) {
                    const maximum = Math.max(0, element.scrollHeight - element.clientHeight);
                    const hasRoom =
                        direction === 0 ||
                        (direction < 0 && element.scrollTop > 0.5) ||
                        (direction > 0 && element.scrollTop < maximum - 0.5);
                    if (maximum > 1 && hasRoom) return true;
                }
            }
            element = element.parentElement;
        }

        return false;
    }

    function handleWheel(event: WheelEvent): void {
        const direction = event.deltaY < 0 ? -1 : event.deltaY > 0 ? 1 : 0;
        if (nestedScrollportOwns(event.target, direction)) return;
        const element = viewport.value;
        // Chromium can apply the compositor scroll before a passive wheel handler runs.
        // At the live edge, the current top is then already the destination, so adding
        // deltaY appears to request no movement. Still record the user's return intent;
        // otherwise ConversationPanel keeps output paused even if scroll handling sees
        // the viewport at the end.
        if (direction > 0 && readState().atEnd) {
            userScrollRevision += 1;
            setFollowing(true);
            scrollIntentUntil = 0;
            scheduleMeasure();
            return;
        }
        if (direction !== 0) {
            const withinWheelSequence =
                wheelScrollTarget !== null && Date.now() <= scrollIntentUntil;
            const initialTop = withinWheelSequence
                ? (wheelScrollStartTop ?? element?.scrollTop ?? 0)
                : (element?.scrollTop ?? 0);
            const base = withinWheelSequence
                ? (wheelScrollTarget ?? element?.scrollTop ?? 0)
                : (element?.scrollTop ?? 0);
            const delta =
                event.deltaMode === WheelEvent.DOM_DELTA_LINE
                    ? event.deltaY * 16
                    : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
                      ? event.deltaY * (element?.clientHeight ?? 0)
                      : event.deltaY;
            const destination = base + delta;
            const maxScrollTop = element
                ? Math.max(0, element.scrollHeight - element.clientHeight)
                : 0;
            wheelScrollTarget = Math.min(Math.max(0, destination), maxScrollTop);
            wheelScrollStartTop = initialTop;
            wheelScrollRequestedMove = wheelScrollTarget !== initialTop;
            wheelScrollPending = true;
            scrollIntentUntil = Date.now() + USER_SCROLL_INTENT_MS;
        }
        interruptProgrammaticScroll();
        if (wheelScrollRequestedMove && wheelScrollTarget !== null) {
            const maxScrollTop = element
                ? Math.max(0, element.scrollHeight - element.clientHeight)
                : 0;
            setFollowing(maxScrollTop - wheelScrollTarget <= END_TOLERANCE);
        }
    }

    function handleTouchStart(event: TouchEvent): void {
        touchOwnsNestedScroll = nestedScrollportOwns(event.target, 0);
        if (touchOwnsNestedScroll) return;
        interruptProgrammaticScroll();
        touchStartScrollTop = viewport.value?.scrollTop ?? 0;
    }

    function handleTouchMove(): void {
        const element = viewport.value;
        if (!touchOwnsNestedScroll && element && element.scrollTop !== touchStartScrollTop) {
            userScrollRevision += 1;
            markScrollIntent();
            if (element.scrollTop < touchStartScrollTop) setFollowing(false);
        }
    }

    function handleViewportKeyboard(event: KeyboardEvent): void {
        const scrollKeys = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '];
        const direction: -1 | 0 | 1 =
            event.key === 'ArrowUp' ||
            event.key === 'PageUp' ||
            event.key === 'Home' ||
            (event.key === ' ' && event.shiftKey)
                ? -1
                : ['ArrowDown', 'PageDown', 'End'].includes(event.key) ||
                    (event.key === ' ' && !event.shiftKey)
                  ? 1
                  : 0;
        if (nestedScrollportOwns(event.target, direction)) return;
        if (scrollKeys.includes(event.key)) {
            markScrollIntent();
            interruptProgrammaticScroll();
        }
        if (event.key === 'Home') {
            event.preventDefault();
            const movedAwayFromLiveEdge = readState().scrollTop > 1;
            if (movedAwayFromLiveEdge) {
                userScrollRevision += 1;
                setFollowing(false);
            }
            // The first navigation item can start below the viewport's origin.
            scrollViewportTo(0, 'auto');
            return;
        }
        if (event.key === 'End') {
            event.preventDefault();
            userScrollRevision += 1;
            scrollToEnd('auto');
            return;
        }
        if (
            (['ArrowDown', 'PageDown'].includes(event.key) ||
                (event.key === ' ' && !event.shiftKey)) &&
            readState().atEnd
        ) {
            userScrollRevision += 1;
            setFollowing(true);
        }
    }

    function handleResize(): void {
        const element = viewport.value;
        if (
            element &&
            props.preserveScrollPosition &&
            !following.value &&
            !programmaticScroll &&
            wheelScrollTarget !== null
        ) {
            if (
                wheelScrollPending &&
                wheelScrollRequestedMove &&
                lastObservedScrollTop !== null &&
                element.scrollTop !== lastObservedScrollTop
            ) {
                userScrollRevision += 1;
            }
            const maxScrollTop = Math.max(0, element.scrollHeight - element.clientHeight);
            element.scrollTop = Math.min(Math.max(0, wheelScrollTarget), maxScrollTop);
            lastObservedScrollTop = element.scrollTop;
            wheelScrollPending = false;
        }
        if (element && measuredState && measuredState.clientHeight !== element.clientHeight) {
            emit('viewportResize', element.clientHeight);
        }
        // A streaming line wrap grows the content between layout and paint.
        // Pin synchronously so following output never shows the old scroll
        // position for one frame before the deferred measurement catches up.
        if (props.followOutput && following.value) {
            scrollToEndIfNeeded('auto');
        }
        scheduleMeasure(false, true);
    }

    function setupResizeObserver(): void {
        if (typeof ResizeObserver === 'undefined') return;
        resizeObserver = new ResizeObserver(handleResize);
        if (content.value) resizeObserver.observe(content.value);
        if (viewport.value) resizeObserver.observe(viewport.value);
        if (footer.value) resizeObserver.observe(footer.value);
    }

    function handlePointerEnter(event: PointerEvent, id: string): void {
        if (event.pointerType === 'mouse' && event.buttons === 0) {
            hoveredItemId.value = id;
        }
    }

    function handlePointerLeave(event: PointerEvent): void {
        if (event.pointerType !== 'touch') hoveredItemId.value = null;
    }

    function handlePointerDown(event: PointerEvent, id: string): void {
        focusedItemId.value = null;
        if (event.pointerType !== 'mouse') pinnedItemId.value = id;
    }

    function handleFocus(event: FocusEvent, id: string): void {
        if ((event.currentTarget as HTMLElement).matches(':focus-visible')) {
            focusedItemId.value = id;
        }
    }

    function handleBlur(event: FocusEvent): void {
        const next = event.relatedTarget as Node | null;
        if (!rail.value?.contains(next)) {
            focusedItemId.value = null;
            pinnedItemId.value = null;
        }
    }

    function handleRailItemSelect(item: MessageScrollerItem): void {
        emit('itemSelect', item);
        scrollToItem(item.id, { align: 'center' });
    }

    function handleOutsidePointerDown(event: PointerEvent): void {
        if (!rail.value?.contains(event.target as Node)) {
            pinnedItemId.value = null;
        }
    }

    function handleGlobalEscape(event: KeyboardEvent): void {
        if (event.key === 'Escape') pinnedItemId.value = null;
    }

    function addPinnedDismissListeners(): void {
        window.addEventListener('pointerdown', handleOutsidePointerDown, true);
        window.addEventListener('keydown', handleGlobalEscape, true);
    }

    function removePinnedDismissListeners(): void {
        window.removeEventListener('pointerdown', handleOutsidePointerDown, true);
        window.removeEventListener('keydown', handleGlobalEscape, true);
    }

    watch(pinnedItemId, (id) => {
        removePinnedDismissListeners();
        if (id) addPinnedDismissListeners();
    });

    watch(() => props.items, handleResize, { deep: true, flush: 'post' });

    watch(
        () => props.followOutput,
        async (enabled) => {
            if (!enabled) {
                setFollowing(false);
                return;
            }

            setFollowing(true);
            await nextTick();
            scrollToEnd('auto');
        }
    );

    watch(railVisible, (visible) => {
        if (visible) {
            scheduleMeasure(false);
            return;
        }
        railHeight.value = 0;
    });

    watch(rail, (element) => {
        railHeight.value = element?.clientHeight ?? 0;
    });

    watch(
        footer,
        (element, previous) => {
            if (previous && previous !== element) resizeObserver?.unobserve(previous);
            if (element) resizeObserver?.observe(element);
            handleResize();
        },
        { flush: 'post' }
    );

    onMounted(async () => {
        setupResizeObserver();
        await nextTick();
        if (props.followOutput) scrollToEnd('auto');
        measure(false);
    });

    onBeforeUnmount(() => {
        resizeObserver?.disconnect();
        resizeObserver = null;
        removePinnedDismissListeners();
        interruptProgrammaticScroll();
        if (measureFrame !== null) cancelFrame(measureFrame);
        measureFrame = null;
    });

    defineExpose({
        focus,
        getState,
        getViewportElement: () => viewport.value,
        getContentHeight,
        isAtEnd,
        recalculate: () => measure(false),
        scrollBy,
        scrollToEnd,
        scrollToItem,
        setFollowing,
    });
</script>

<template>
    <div data-slot="message-scroller" class="relative flex h-full min-h-0 w-full flex-col">
        <div class="relative flex min-h-0 w-full flex-1 overflow-hidden">
            <nav
                v-if="railVisible"
                ref="rail"
                :aria-label="navigationLabel"
                class="absolute inset-y-3 right-1.5 z-10 grid w-4 content-center py-1"
                :style="railStyle"
                data-slot="message-scroller-rail"
            >
                <button
                    v-for="(item, index) in displayItems"
                    :key="item.id"
                    type="button"
                    class="relative flex w-full items-center justify-end outline-none hover:text-search-control focus-visible:text-search-control"
                    :class="
                        visibleItemIds.has(item.id)
                            ? 'text-message-rail-visible'
                            : 'text-message-rail-tick'
                    "
                    :style="{ height: `${railItemSize}px` }"
                    :aria-label="item.ariaLabel ?? item.label"
                    :aria-current="item.id === activeItemId ? 'location' : undefined"
                    data-slot="message-scroller-rail-item"
                    @pointerenter="handlePointerEnter($event, item.id)"
                    @pointerleave="handlePointerLeave"
                    @pointerdown="handlePointerDown($event, item.id)"
                    @focus="handleFocus($event, item.id)"
                    @blur="handleBlur"
                    @click="handleRailItemSelect(item)"
                >
                    <motion.span
                        aria-hidden="true"
                        class="block h-0.5 w-2.5 origin-right rounded-full bg-current"
                        :animate="{
                            scaleX: railTickScale(index),
                        }"
                        :transition="reducedMotion ? { duration: 0 } : railTickTransition(index)"
                        :data-tick-scale="railTickScale(index)"
                        data-slot="message-scroller-tick"
                    />
                </button>

                <Tooltip :open="Boolean(displayedItem)" @update:open="!$event && dismissPreview()">
                    <TooltipTrigger
                        as="span"
                        :reference="previewAnchor"
                        class="hidden"
                        aria-hidden="true"
                    />
                    <TooltipContent
                        v-if="displayedItem"
                        side="left"
                        class="pointer-events-none w-64"
                    >
                        <div data-slot="message-scroller-preview">
                            <p class="truncate font-medium">{{ displayedItem.label }}</p>
                            <p
                                v-if="displayedItem.description"
                                class="mt-1 line-clamp-3 text-text-secondary"
                                data-slot="message-scroller-preview-description"
                            >
                                {{ displayedItem.description }}
                            </p>
                        </div>
                    </TooltipContent>
                </Tooltip>
            </nav>

            <div class="min-h-0 min-w-0 flex-1">
                <section
                    ref="viewport"
                    data-slot="message-scroller-viewport"
                    tabindex="0"
                    :aria-label="label"
                    :data-scrollbar="scrollbar"
                    :class="viewportClasses"
                    :style="[{ overflowAnchor: 'none' }, viewportStyle]"
                    @scroll.passive="handleScroll"
                    @wheel.passive="handleWheel"
                    @touchstart.passive="handleTouchStart"
                    @touchmove.passive="handleTouchMove"
                    @pointermove.passive="handleViewportPointerIntent"
                    @keydown="handleViewportKeyboard"
                >
                    <div
                        ref="content"
                        role="log"
                        aria-live="polite"
                        aria-relevant="additions text"
                        :aria-busy="busy"
                        :class="contentClasses"
                        data-slot="message-scroller-content"
                    >
                        <slot />
                    </div>
                </section>
            </div>
        </div>
        <div v-if="$slots.footer" ref="footer" class="shrink-0" data-slot="message-scroller-footer">
            <slot name="footer" />
        </div>
    </div>
</template>
