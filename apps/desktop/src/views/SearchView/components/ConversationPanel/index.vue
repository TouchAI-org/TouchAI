<!--
  - Copyright (c) 2026. Qian Cheng. Licensed under GPL v3
  -->

<template>
    <ConversationReadingColumn
        :width="conversationContentWidth"
        :controls="scrollerId"
        @commit="saveContentWidth"
        @scroll-by="scrollByDelta"
        @wheel.capture.passive="handleUserNavigationIntent"
        @touchstart.capture.passive="handleUserNavigationIntent"
        @pointerdown.capture="handleUserNavigationIntent"
        @keydown.capture="handleNavigationKeydown"
    >
        <ConversationToolbar
            ref="conversationToolbar"
            :is-pinned="isPinned"
            :keep-visible-on-blur="keepVisibleOnBlur"
            :is-maximized="isMaximized"
            :can-pin="messages.length > 0"
            :disabled="toolbarDisabled"
            :history-open="historyOpen"
            :preview-open="previewOpen"
            :start-dragging="startDragging"
            :keybindings="searchKeybindings"
            @pin-change="emit('pinChange', $event)"
            @keep-visible-on-blur-change="emit('keepVisibleOnBlurChange', $event)"
            @maximize-toggle="emit('maximizeToggle')"
            @new-session="emit('newSession')"
            @history-open-change="emit('historyOpenChange', $event)"
            @history-prefetch="emit('historyPrefetch', $event)"
            @wheel="scrollByDelta"
            @drag-start="emit('dragStart')"
            @drag-end="emit('dragEnd')"
            @shortcuts-reveal-change="shortcutsRevealed = $event"
        />

        <span class="sr-only" role="status" aria-live="polite" aria-atomic="true">
            {{
                compactionAnnouncement === 'compacting'
                    ? tt('正在压缩上下文')
                    : compactionAnnouncement === 'compacted'
                      ? tt('上下文已压缩')
                      : ''
            }}
        </span>

        <MessageScroller
            :id="scrollerId"
            ref="conversationScroller"
            :items="messageRailItems"
            :follow-output="followsOutput"
            :follow-threshold="56"
            :preserve-scroll-position="isLoading && !navigationTarget"
            :smooth="false"
            :busy="isLoading"
            navigation="rail"
            scrollbar="hidden"
            :label="t('conversation.scroller.label')"
            :navigation-label="t('conversation.scroller.navigation')"
            :empty-label="t('conversation.scroller.message')"
            class="h-full"
            :viewport-class="conversationViewportClass"
            :viewport-style="{ '--text-reading': `${conversationFontSize}px` }"
            content-class="mx-auto flow-root min-h-0 w-full max-w-(--column-width)"
            :item-scroll-target="scrollToMessageById"
            :item-ranges="railItemRange"
            :rail-inset-top="56"
            @follow-change="handleFollowChange"
            @state-change="handleScrollerStateChange"
            @content-resize="handleContentResize"
            @viewport-resize="handleScrollerViewportResize"
        >
            <!-- Virtua reads scrollRef on the first animation frame; render the rows for the initial window measurement. -->
            <Virtualizer
                :key="firstRowKey"
                ref="messageVirtualizer"
                :data="conversationMessages"
                :scroll-ref="scrollViewport ?? undefined"
                :buffer-size="Math.max(200, viewportHeight)"
                :keep-mounted="mountedIndexes"
                :item-props="messageRowProps"
                :style="
                    virtualizeMessages ? undefined : { height: 'auto', contain: 'layout style' }
                "
                @resize="scheduleNavigationMeasure"
            >
                <template #default="{ item, index }">
                    <div
                        :key="rowKeys.get(item.id)"
                        class="flow-root"
                        :class="messageSpacingClass(item, index)"
                    >
                        <!-- Virtua measures the outer row's content box; keep spacing inside it. -->
                        <StatusDivider
                            v-if="operationTransitionByMessageId.get(item.id) === 'toChat'"
                            icon="compress"
                            :label="t('search.modelSwitch.toChat')"
                        />
                        <StatusDivider
                            v-else-if="operationTransitionByMessageId.get(item.id) === 'toImage'"
                            icon="image"
                            :label="t('search.modelSwitch.toImage')"
                        />
                        <ModelSetupCard
                            v-if="item.id === modelSetupMessageId"
                            :disabled="isLoading"
                            @retry="emit('retryModelSetup')"
                            @choose-model="emit('chooseSetupModel')"
                        />
                        <MessageItem
                            v-else
                            :message="item"
                            :editing="item.id === editingPendingMessageId"
                            :actions-disabled="
                                Boolean(editingPendingMessageId) &&
                                item.id !== editingPendingMessageId
                            "
                            @regenerate="handleRegenerateMessage"
                            @answer-phase-change="handleAnswerPhaseChange"
                            @pending-action="handlePendingAction"
                        />
                    </div>
                </template>
            </Virtualizer>
            <div
                v-if="pendingTailDisplayMessages.length > 0"
                data-testid="pending-message-tail"
                class="flow-root"
            >
                <div class="mx-auto w-full max-w-(--column-width) pb-4">
                    <div
                        v-for="message in steerDisplayMessages"
                        :key="message.id"
                        :data-message-id="message.id"
                        :data-message-role="message.role"
                        :data-testid="`pending-steer-message-${message.id}`"
                        class="flow-root pb-4"
                    >
                        <MessageItem
                            :message="message"
                            :editing="message.id === editingPendingMessageId"
                            :actions-disabled="
                                Boolean(editingPendingMessageId) &&
                                message.id !== editingPendingMessageId
                            "
                            @regenerate="handleRegenerateMessage"
                            @pending-action="handlePendingAction"
                        />
                    </div>
                    <VueDraggable
                        v-if="queuedDisplayMessages.length > 0"
                        v-model="queuedDisplayMessages"
                        data-testid="pending-queue-list"
                        tag="div"
                        draggable="[data-queue-message]"
                        handle="[data-queue-drag-handle]"
                        filter="button, a, img"
                        :animation="160"
                        :disabled="
                            queuedDisplayMessages.length < 2 || Boolean(editingPendingMessageId)
                        "
                        :force-fallback="true"
                        :fallback-on-body="true"
                        :fallback-tolerance="4"
                        ghost-class="invisible"
                        @start="cancelNavigationForUser"
                    >
                        <div
                            v-for="message in queuedDisplayMessages"
                            :key="message.id"
                            :data-queue-message="message.id"
                            :data-message-id="message.id"
                            :data-message-role="message.role"
                            class="flow-root pb-4"
                            :class="
                                queuedDisplayMessages.length > 1
                                    ? 'queue-message-item--sortable'
                                    : undefined
                            "
                        >
                            <MessageItem
                                :message="message"
                                :editing="message.id === editingPendingMessageId"
                                :sortable="
                                    queuedDisplayMessages.length > 1 &&
                                    !Boolean(editingPendingMessageId)
                                "
                                :actions-disabled="
                                    Boolean(editingPendingMessageId) &&
                                    message.id !== editingPendingMessageId
                                "
                                @regenerate="handleRegenerateMessage"
                                @pending-action="handlePendingAction"
                            />
                        </div>
                    </VueDraggable>
                </div>
            </div>
        </MessageScroller>

        <Transition name="t-fade">
            <div
                v-if="showScrollToBottom"
                class="scroll-fade-overlay pointer-events-none absolute right-0 bottom-0 left-0 flex h-20 items-end justify-center rounded-card pb-4"
            >
                <ShortcutButton
                    type="button"
                    variant="floating"
                    :revealed="shortcutsRevealed"
                    :shortcut="formatShortcutForDisplay('Mod+Down')"
                    class="pointer-events-auto"
                    :aria-label="t('conversation.scroller.scrollToBottom')"
                    @click="scrollToBottom"
                >
                    <AppIcon name="arrow-down" class="size-3.5" />
                </ShortcutButton>
            </div>
        </Transition>
    </ConversationReadingColumn>
</template>

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { MARKDOWN_SCROLL_ROOT_KEY } from '@components/markdownScrollRoot';
    import { ShortcutButton } from '@components/ui/button';
    import StatusDivider from '@components/ui/status-divider/StatusDivider.vue';
    import { useMotion } from '@composables/useMotion';
    import { storeToRefs } from 'pinia';
    import { Virtualizer, type VirtualizerHandle } from 'virtua/vue';
    import {
        computed,
        nextTick,
        onBeforeUnmount,
        onMounted,
        provide,
        ref,
        useId,
        watch,
    } from 'vue';
    import { VueDraggable } from 'vue-draggable-plus';

    import type { PendingUserMessage } from '@/app/api/agent/contracts';
    import type { ContextCompactionMessagePart, SessionMessage } from '@/app/api/agent/history';
    import { log } from '@/app/api/diagnostics';
    import { notify } from '@/app/api/windows/notifications';
    import {
        MessageScroller,
        type MessageScrollerHandle,
        type MessageScrollerItem,
        type MessageScrollerScrollOptions,
        type MessageScrollerState,
    } from '@/components/ui/message-scroller';
    import { t, tt } from '@/i18n';
    import { useSettingsStore } from '@/stores/settings';
    import { formatShortcutForDisplay } from '@/utils/shortcuts';

    import ConversationReadingColumn from './components/ConversationReadingColumn.vue';
    import ConversationToolbar from './components/ConversationToolbar.vue';
    import MessageItem from './components/MessageItem.vue';
    import ModelSetupCard from './components/ModelSetupCard.vue';
    import {
        type NavigationTarget,
        resolveDesiredOffset,
        resolveNavigationCorrection,
    } from './navigationAnchor';
    import { provideOutputGrowth } from './outputDisclosure';
    import { toPendingSessionMessage } from './pendingMessages';
    import { conversationRowKeys } from './rowKeys';

    defineOptions({
        name: 'SearchConversationPanel',
    });

    interface Props {
        messages: SessionMessage[];
        modelSetupMessageId?: string | null;
        pendingMessages?: PendingUserMessage[];
        editingPendingMessageId?: string | null;
        isLoading: boolean;
        error: Error | null;
        isPinned: boolean;
        keepVisibleOnBlur?: boolean;
        isMaximized?: boolean;
        /** Folded content needed to fill the card; Infinity until the auto-sized window settles. */
        autoCollapseContentHeight?: number;
        historyOpen: boolean;
        previewOpen?: boolean;
        toolbarDisabled?: boolean;
        startDragging: (event: MouseEvent) => Promise<void>;
    }

    const props = withDefaults(defineProps<Props>(), {
        modelSetupMessageId: null,
        pendingMessages: () => [],
        editingPendingMessageId: null,
        autoCollapseContentHeight: undefined,
        previewOpen: false,
        toolbarDisabled: false,
        isMaximized: false,
        keepVisibleOnBlur: false,
    });

    const emit = defineEmits<{
        regenerateMessage: [messageId: string];
        retryModelSetup: [];
        chooseSetupModel: [];
        pinChange: [isPinned: boolean];
        keepVisibleOnBlurChange: [keepVisibleOnBlur: boolean];
        maximizeToggle: [];
        newSession: [];
        historyOpenChange: [payload: { open: boolean; anchorElement: HTMLElement | null }];
        historyPrefetch: [anchorElement: HTMLElement | null];
        dragStart: [];
        dragEnd: [];
        latestContentVisibilityChange: [visible: boolean];
        contentResize: [height: number];
        automaticReadingStart: [];
        pendingAction: [action: 'sendNow' | 'edit' | 'remove' | 'cancelEdit', messageId: string];
        reorderPendingMessages: [orderedMessageIds: string[]];
    }>();

    function handlePendingAction(
        action: 'sendNow' | 'edit' | 'remove' | 'cancelEdit',
        messageId: string
    ): void {
        emit('pendingAction', action, messageId);
    }

    const conversationScroller = ref<MessageScrollerHandle | null>(null);
    const messageVirtualizer = ref<VirtualizerHandle | null>(null);
    const scrollViewport = ref<HTMLElement | null>(null);
    const viewportHeight = ref(0);
    let lastScrollerScrollTop: number | null = null;
    let lastScrollerScrollHeight: number | null = null;
    let lastUserScrollRevision = 0;
    provide(MARKDOWN_SCROLL_ROOT_KEY, () => scrollViewport.value);
    const conversationMessages = computed(() =>
        props.messages.filter((message) => !message.pendingDelivery)
    );
    const operationTransitionByMessageId = computed<Map<string, 'toChat' | 'toImage'>>(() => {
        const transitions = new Map<string, 'toChat' | 'toImage'>();
        let previous: SessionMessage['operation'];
        for (const message of conversationMessages.value) {
            if (message.role !== 'user') continue;
            if (message.operation && previous && message.operation !== previous) {
                transitions.set(message.id, message.operation === 'image' ? 'toImage' : 'toChat');
            }
            previous = message.operation;
        }
        return transitions;
    });
    const rowKeys = computed<Map<string, string>>((previous) =>
        conversationRowKeys(conversationMessages.value, previous)
    );
    const firstRowKey = computed(() => rowKeys.value.get(conversationMessages.value[0]?.id ?? ''));
    const latestMessageId = computed(() => props.messages[props.messages.length - 1]?.id);
    const latestRowKey = computed(() => rowKeys.value.get(latestMessageId.value ?? ''));
    const latestPromptId = computed(() => {
        const messages = props.messages;
        for (let index = messages.length - 1; index >= 0; index -= 1) {
            const message = messages[index];
            if (message?.role === 'user') return message.id;
        }
        return undefined;
    });
    const outputGrowth = provideOutputGrowth(
        () => firstRowKey.value,
        () => props.autoCollapseContentHeight,
        getContentHeight
    );
    const virtualizeMessages = computed(
        () => !outputGrowth.holding.value && conversationMessages.value.length >= 12
    );
    function messageSpacingClass(item: SessionMessage, index: number) {
        const hasFollowingMessage =
            index < conversationMessages.value.length - 1 ||
            pendingTailDisplayMessages.value.length > 0;
        const isCompactTail =
            item.id !== props.modelSetupMessageId &&
            item.role === 'assistant' &&
            (item.isStreaming || item.isCancelled || item.isRetrying || item.isError);
        return hasFollowingMessage || !isCompactTail ? 'pb-4' : undefined;
    }
    function messageRowProps({ item }: { item: SessionMessage }) {
        return {
            'data-message-id': item.id,
            'data-message-role': item.role,
            'data-message-scroller-item': item.id,
            // Short conversations need their natural height before the native window grows.
            style: virtualizeMessages.value
                ? undefined
                : ({ position: 'static', visibility: 'visible' } as const),
        };
    }
    const queuedDisplayMessages = computed<SessionMessage[]>({
        // Derive from the pending collection itself. Streaming history updates
        // every frame; recomputing the queue from displayMessages would hand
        // VueDraggable a new array on each line and make the whole tail twitch.
        get: () =>
            props.pendingMessages
                .filter((message) => message.delivery === 'queue')
                .map(toPendingSessionMessage),
        set: (messages) => {
            emit(
                'reorderPendingMessages',
                messages.map((message) => message.id)
            );
        },
    });
    const steerDisplayMessages = computed<SessionMessage[]>(() =>
        props.pendingMessages
            .filter((message) => message.delivery === 'priority')
            .map(toPendingSessionMessage)
    );
    const pendingTailDisplayMessages = computed(() => [
        ...steerDisplayMessages.value,
        ...queuedDisplayMessages.value,
    ]);
    const waitingForFirstReply = computed(() => {
        const messages = conversationMessages.value;
        if (!props.isLoading || messages.length !== 2 || messages[0]?.role !== 'user') return false;
        const lastMessage = messages[1];
        return (
            lastMessage?.role === 'assistant' &&
            Boolean(lastMessage.isStreaming) &&
            lastMessage.parts.length === 0 &&
            !lastMessage.statusText
        );
    });
    const openedWaiting = ref(false);
    watch(
        firstRowKey,
        () => {
            openedWaiting.value = waitingForFirstReply.value;
        },
        { immediate: true }
    );
    const conversationViewportClass = computed(() =>
        [
            'reading-viewport bg-search-surface',
            openedWaiting.value ? 'pt-18' : 'pt-14',
            waitingForFirstReply.value ? 'pb-6' : 'pb-10',
        ].join(' ')
    );
    const navigationTarget = ref<NavigationTarget | null>(null);
    const navigationMessageId = computed(() => {
        const target = navigationTarget.value;
        if (target && 'replyKey' in target) {
            return latestRowKey.value === target.replyKey ? latestPromptId.value : undefined;
        }
        return target?.messageId;
    });
    function rowContainsMessage(row: SessionMessage, id: string | undefined) {
        return (
            row.id === id ||
            row.parts.some((part) => part.type === 'user_message' && part.id === id)
        );
    }
    const mountedIndexes = computed(() => {
        if (!virtualizeMessages.value) return conversationMessages.value.map((_, index) => index);
        const id = navigationMessageId.value;
        if (!id) return undefined;
        const messages = conversationMessages.value;
        for (let index = messages.length - 1; index >= 0; index -= 1) {
            if (rowContainsMessage(messages[index]!, id)) return [index];
        }
        return undefined;
    });
    let navigationMeasurePending = false;
    let animatedNavigationTop: number | null = null;
    let navigationScrollSettleTimer: ReturnType<typeof setTimeout> | null = null;
    let readingScrollRoom = 0;
    const { reducedMotion, windowVisible } = useMotion();
    const conversationToolbar = ref<{
        getHistoryAnchor: () => HTMLElement | null;
    } | null>(null);
    const settingsStore = useSettingsStore();
    const {
        conversationContentWidth,
        conversationFontSize,
        outputScrollBehavior,
        searchKeybindings,
    } = storeToRefs(settingsStore);
    // The row key survives the live message being replaced by its saved version.
    const automaticReadingKey = ref<string>();
    const userPausedOutput = ref(false);
    const followsOutput = computed(
        () =>
            outputScrollBehavior.value === 'follow_output' ||
            (outputScrollBehavior.value === 'auto' &&
                !userPausedOutput.value &&
                (!automaticReadingKey.value || automaticReadingKey.value !== latestRowKey.value))
    );
    const scrollerId = useId();
    const showScrollToBottom = ref(false);
    const shortcutsRevealed = ref(false);
    const USER_MESSAGE_SCROLL_GAP = 12;
    const NAVIGATION_SCROLL_SETTLE_MS = 240;
    const RAIL_PREVIEW_SOURCE_LENGTH = 320;
    const compactionAnnouncement = ref<ContextCompactionMessagePart['state']>();

    async function saveContentWidth(width: number) {
        try {
            await settingsStore.updateConversationContentWidth(width);
        } catch (error) {
            log.error('Failed to save conversation content width:', error);
            notify({ title: 'TouchAI', body: t('settings.general.saveSettingsFailed') });
        }
    }

    // Keep announcements outside the busy virtual list and ignore restored checkpoints.
    onMounted(() => {
        let announcedCompaction: { messageId: string; id: string } | undefined;
        watch(
            () => {
                // Pending queue cards are appended after the assistant, but
                // they have no output parts. Read the conversation source so a
                // queued message cannot hide an active compaction announcement.
                const message = props.messages[props.messages.length - 1];
                let compaction: ContextCompactionMessagePart | undefined;
                if (message) {
                    for (let index = message.parts.length - 1; index >= 0; index--) {
                        const part = message.parts[index];
                        if (part?.type === 'context_compaction') {
                            compaction = part;
                            break;
                        }
                    }
                }
                return [
                    message?.id,
                    message?.isStreaming,
                    compaction?.id,
                    compaction?.state,
                ] as const;
            },
            ([messageId, streaming, id, state]) => {
                if (messageId && streaming && id && state === 'compacting') {
                    announcedCompaction = { messageId, id };
                    compactionAnnouncement.value = state;
                } else if (
                    state === 'compacted' &&
                    id === announcedCompaction?.id &&
                    messageId === announcedCompaction?.messageId
                ) {
                    compactionAnnouncement.value = state;
                } else {
                    announcedCompaction = undefined;
                    compactionAnnouncement.value = undefined;
                }
            },
            { immediate: true }
        );
    });

    function normaliseMessageText(content: string): string {
        return content.slice(0, RAIL_PREVIEW_SOURCE_LENGTH).replace(/\s+/g, ' ').trim();
    }

    function roleLabel(role: SessionMessage['role']): string {
        return role === 'user'
            ? t('conversation.scroller.user')
            : t('conversation.scroller.assistant');
    }

    const messageRailItems = computed<MessageScrollerItem[]>(() => {
        const turns: MessageScrollerItem[] = [];
        let currentTurn: MessageScrollerItem | undefined;
        let currentTurnHasAssistant = false;

        for (const message of conversationMessages.value) {
            if (message.role === 'user') {
                currentTurn = {
                    id: message.id,
                    label:
                        normaliseMessageText(message.content) || t('conversation.scroller.message'),
                    role: message.role,
                };
                turns.push(currentTurn);
                currentTurnHasAssistant = false;
                continue;
            }

            if (message.role === 'assistant' && currentTurn && !currentTurnHasAssistant) {
                currentTurn.description = normaliseMessageText(message.content) || undefined;
                currentTurnHasAssistant = true;
            }
        }

        return turns.map((item, turnIndex) => ({
            ...item,
            ariaLabel: t('conversation.scroller.jumpToMessage', {
                role: roleLabel('user'),
                index: turnIndex + 1,
                total: turns.length,
            }),
        }));
    });

    const turnIndexes = computed(() => {
        const turns = new Map<string, { first: number; last: number }>();
        let turn: { first: number; last: number } | undefined;
        conversationMessages.value.forEach((message, index) => {
            if (message.role === 'user') {
                turn = { first: index, last: index };
                turns.set(message.id, turn);
            } else if (turn) {
                turn.last = index;
            }
        });
        return turns;
    });

    function railItemRange(itemId: string): { top: number; bottom: number } | null {
        const turn = turnIndexes.value.get(itemId);
        const virtualizer = messageVirtualizer.value;
        if (!virtualizeMessages.value || !turn || !virtualizer) return null;
        // Convert virtual list coordinates to the scrolling viewport's coordinates.
        const base = (scrollViewport.value?.scrollTop ?? 0) - virtualizer.scrollOffset;
        return {
            top: base + virtualizer.getItemOffset(turn.first),
            bottom:
                base + virtualizer.getItemOffset(turn.last) + virtualizer.getItemSize(turn.last),
        };
    }

    function focus() {
        conversationScroller.value?.focus();
    }

    function revealLatestContent(behavior: 'auto' | 'smooth' = 'auto') {
        userPausedOutput.value = false;
        automaticReadingKey.value = undefined;
        resetNavigation();
        showScrollToBottom.value = false;
        void nextTick(() => conversationScroller.value?.scrollToEnd(behavior));
    }

    function scrollByDelta(deltaY: number) {
        handleUserNavigationIntent();
        conversationScroller.value?.scrollBy(deltaY);
    }

    function getHistoryAnchor() {
        return conversationToolbar.value?.getHistoryAnchor() ?? null;
    }

    function isLatestContentVisible() {
        return conversationScroller.value?.isAtEnd() ?? true;
    }

    function getContentHeight() {
        return conversationScroller.value?.getContentHeight() ?? 0;
    }

    function handleContentResize(height: number) {
        outputGrowth.considerHeight(height);
        const viewport = scrollViewport.value;
        if (viewport && readingScrollRoom && !navigationTarget.value) {
            setReadingScrollRoom(
                Math.min(
                    readingScrollRoom,
                    requiredReadingScrollRoom(viewport.scrollTop, height, viewport)
                )
            );
        }
        scheduleNavigationMeasure();
        emit('contentResize', height);
    }

    defineExpose({
        focus,
        revealLatestContent,
        scrollByDelta,
        getHistoryAnchor,
        isLatestContentVisible,
        getContentHeight,
    });

    function handleRegenerateMessage(messageId: string) {
        emit('regenerateMessage', messageId);
    }

    function handleScrollerStateChange(state: MessageScrollerState) {
        const userScrolled = recordUserScroll(state);
        handleScrollerViewportResize(state.clientHeight, state, userScrolled);
        const viewport = scrollViewport.value;
        const previousScrollTop = lastScrollerScrollTop;
        const outputGrew =
            lastScrollerScrollHeight !== null && state.scrollHeight > lastScrollerScrollHeight;
        const preserveReadingPosition = Boolean(
            props.isLoading &&
            !state.following &&
            !userScrolled &&
            !navigationTarget.value &&
            outputGrew &&
            previousScrollTop !== null &&
            viewport &&
            state.scrollTop < previousScrollTop
        );

        if (preserveReadingPosition && viewport && previousScrollTop !== null) {
            const maxScrollTop = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
            viewport.scrollTop = Math.min(previousScrollTop, maxScrollTop);
        }

        lastScrollerScrollTop = viewport?.scrollTop ?? state.scrollTop;
        lastScrollerScrollHeight = state.scrollHeight;
        if (preserveReadingPosition) conversationScroller.value?.recalculate();
        showScrollToBottom.value = state.overflowing && !state.atEnd;
        emit('latestContentVisibilityChange', state.atEnd);
    }

    function handleScrollerViewportResize(
        clientHeight: number,
        state = conversationScroller.value?.getState(),
        userScrolled?: boolean
    ): void {
        const acceptedUserScroll =
            userScrolled ?? Boolean(state && state.userScrollRevision > lastUserScrollRevision);
        if (viewportHeight.value === clientHeight) return;

        const previousViewportHeight = viewportHeight.value;
        viewportHeight.value = clientHeight;
        if (
            previousViewportHeight > 0 &&
            clientHeight > previousViewportHeight &&
            state &&
            !acceptedUserScroll &&
            !state.following &&
            !navigationTarget.value &&
            lastScrollerScrollTop !== null &&
            state.scrollTop < lastScrollerScrollTop
        ) {
            preserveReadingPositionAfterViewportGrowth(lastScrollerScrollTop);
        }
        scheduleNavigationMeasure();
    }

    function recordUserScroll(state: MessageScrollerState): boolean {
        const userScrolled = state.userScrollRevision > lastUserScrollRevision;
        lastUserScrollRevision = state.userScrollRevision;
        if (userScrolled && outputScrollBehavior.value === 'auto') {
            if (state.atEnd) {
                userPausedOutput.value = false;
                automaticReadingKey.value = undefined;
            } else {
                userPausedOutput.value = true;
                if (!state.following && latestRowKey.value) {
                    automaticReadingKey.value = latestRowKey.value;
                }
            }
        }
        return userScrolled;
    }

    function preserveReadingPositionAfterViewportGrowth(top: number): void {
        const viewport = scrollViewport.value;
        if (!viewport || navigationTarget.value) return;

        const requiredRoom = requiredReadingScrollRoom(top, getContentHeight(), viewport);
        if (requiredRoom > readingScrollRoom) setReadingScrollRoom(requiredRoom);

        if (viewport.scrollTop >= top - 1) return;
        if (Math.max(0, viewport.scrollHeight - viewport.clientHeight) < top - 1) return;

        viewport.scrollTop = top;
        lastScrollerScrollTop = viewport.scrollTop;
        conversationScroller.value?.recalculate();
    }

    function handleFollowChange(following: boolean) {
        if (following) resetNavigation();
    }

    function handleAnswerPhaseChange(messageId: string, reading: boolean) {
        const scroller = conversationScroller.value;
        const replyKey = latestRowKey.value;
        if (
            outputScrollBehavior.value !== 'auto' ||
            messageId !== latestMessageId.value ||
            !scroller ||
            !replyKey
        ) {
            return;
        }
        if (!reading) {
            const target = navigationTarget.value;
            if (
                automaticReadingKey.value === replyKey &&
                ((target && 'replyKey' in target && target.replyKey === replyKey) ||
                    scroller.isAtEnd())
            ) {
                automaticReadingKey.value = undefined;
            }
            return;
        }
        emit('automaticReadingStart');
        if (automaticReadingKey.value === replyKey || !latestPromptId.value) return;
        automaticReadingKey.value = replyKey;
        if (scroller.getState().following) {
            anchorMessage({ replyKey });
        }
    }

    function scrollToMessageById(
        messageId: string,
        options: MessageScrollerScrollOptions = {}
    ): boolean {
        if (
            !virtualizeMessages.value ||
            !messageVirtualizer.value ||
            !conversationMessages.value.some((row) => rowContainsMessage(row, messageId))
        ) {
            return false;
        }
        // Mount the target first. scrollToIndex's own resize correction would race
        // the virtualizer's relative compensation when neighbouring rows are measured.
        anchorMessage({
            messageId,
            align: options.align ?? 'center',
            gap: options.offset ?? 0,
        });
        return true;
    }

    function anchorMessage(target: NavigationTarget) {
        cancelNavigation();
        const viewport = scrollViewport.value;
        if ('replyKey' in target && viewport) {
            // Reserve the starting position before folding can clamp the native scroll range.
            setReadingScrollRoom(
                Math.max(readingScrollRoom, viewport.scrollTop + viewport.clientHeight)
            );
        } else {
            setReadingScrollRoom(0);
        }
        conversationScroller.value?.setFollowing(false);
        navigationTarget.value = target;
        scheduleNavigationMeasure();
    }

    function scheduleNavigationMeasure(): void {
        if (!navigationTarget.value || navigationMeasurePending) return;
        navigationMeasurePending = true;
        // Align after virtua commits measured offsets and scroll compensation.
        void nextTick(() => {
            navigationMeasurePending = false;
            const target = navigationTarget.value;
            const id = navigationMessageId.value;
            const viewport = scrollViewport.value;
            if (!target || !id || !viewport) return;
            const element = viewport.querySelector<HTMLElement>(
                `[data-message-id="${CSS.escape(id)}"]`
            );
            if (!element) return;
            const automatic = 'replyKey' in target;
            const bubble = automatic
                ? element.querySelector<HTMLElement>('[data-slot="user-message-bubble"]')
                : null;
            const rect = (bubble ?? element).getBoundingClientRect();
            const desiredOffset =
                'replyKey' in target
                    ? Number.parseFloat(getComputedStyle(viewport).paddingTop) || 0
                    : resolveDesiredOffset(
                          target.align,
                          target.gap,
                          rect.height,
                          viewport.clientHeight
                      );
            const correction = resolveNavigationCorrection(
                rect.top - viewport.getBoundingClientRect().top,
                desiredOffset
            );
            const requestedTop = Math.max(0, viewport.scrollTop + correction);
            if (automatic) {
                setReadingScrollRoom(
                    requiredReadingScrollRoom(
                        Math.max(requestedTop, viewport.scrollTop),
                        getContentHeight(),
                        viewport
                    )
                );
            }
            const top = Math.min(
                Math.max(0, viewport.scrollHeight - viewport.clientHeight),
                requestedTop
            );
            if (animatedNavigationTop !== null && Math.abs(top - animatedNavigationTop) <= 1)
                return;
            if (Math.abs(top - viewport.scrollTop) <= 1) {
                if (automatic) releaseNavigationScrollRoom();
                return;
            }
            if (!automatic) {
                viewport.scrollTop = top;
                return;
            }
            const smooth = !reducedMotion.value && windowVisible.value;
            animatedNavigationTop = smooth ? top : null;
            viewport.scrollTo({ top, behavior: smooth ? 'smooth' : 'instant' });
            if (smooth) scheduleNavigationScrollSettle();
            else releaseNavigationScrollRoom();
        });
    }

    function releaseNavigationScrollRoom(): void {
        const viewport = scrollViewport.value;
        if (!viewport || !readingScrollRoom) return;
        setReadingScrollRoom(
            requiredReadingScrollRoom(viewport.scrollTop, getContentHeight(), viewport)
        );
    }

    function handleUserNavigationIntent(): void {
        cancelNavigation();
    }

    function clearNavigationScrollSettleTimer(): void {
        if (navigationScrollSettleTimer === null) return;
        clearTimeout(navigationScrollSettleTimer);
        navigationScrollSettleTimer = null;
    }

    function completeNavigationScroll(): void {
        clearNavigationScrollSettleTimer();
        const viewport = scrollViewport.value;
        if (animatedNavigationTop === null || !viewport) return;
        const top = animatedNavigationTop;
        animatedNavigationTop = null;
        if (Math.abs(viewport.scrollTop - top) > 1) {
            viewport.scrollTo({ top, behavior: 'instant' });
        }
        releaseNavigationScrollRoom();
    }

    function scheduleNavigationScrollSettle(): void {
        if (animatedNavigationTop === null) return;
        clearNavigationScrollSettleTimer();
        navigationScrollSettleTimer = setTimeout(
            completeNavigationScroll,
            NAVIGATION_SCROLL_SETTLE_MS
        );
    }

    function handleNavigationScroll(): void {
        if (animatedNavigationTop !== null) {
            scheduleNavigationScrollSettle();
            return;
        }
        if (!navigationTarget.value) releaseNavigationScrollRoom();
    }

    function handleNavigationScrollEnd(): void {
        completeNavigationScroll();
    }

    function requiredReadingScrollRoom(top: number, contentHeight: number, viewport: HTMLElement) {
        return top > 1 && contentHeight > 0
            ? Math.max(0, Math.ceil(top + viewport.clientHeight - contentHeight))
            : 0;
    }

    function setReadingScrollRoom(height: number): void {
        const viewport = scrollViewport.value;
        if (!viewport || readingScrollRoom === height) return;
        readingScrollRoom = height;
        if (height) viewport.style.setProperty('--reading-scroll-room', `${height}px`);
        else viewport.style.removeProperty('--reading-scroll-room');
    }

    function cancelNavigation(): void {
        navigationTarget.value = null;
        clearNavigationScrollSettleTimer();
        const viewport = scrollViewport.value;
        if (animatedNavigationTop !== null) {
            animatedNavigationTop = null;
            viewport?.scrollTo({ top: viewport.scrollTop, behavior: 'instant' });
        }
        releaseNavigationScrollRoom();
    }

    function cancelNavigationForUser(): void {
        if (outputScrollBehavior.value === 'auto') {
            userPausedOutput.value = true;
            if (latestRowKey.value) automaticReadingKey.value = latestRowKey.value;
        }
        cancelNavigation();
    }

    function resetNavigation(): void {
        cancelNavigation();
        setReadingScrollRoom(0);
    }

    function handleNavigationKeydown(event: KeyboardEvent): void {
        if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
        if (
            ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)
        ) {
            cancelNavigation();
        }
    }

    function refreshScrollToBottomVisibility() {
        const state = conversationScroller.value?.getState();
        showScrollToBottom.value = Boolean(state?.overflowing && !state.atEnd);
        emit('latestContentVisibilityChange', state?.atEnd ?? true);
    }

    function scrollToUserMessageTop(messageId: string, gap = USER_MESSAGE_SCROLL_GAP): boolean {
        return (
            conversationScroller.value?.scrollToItem(messageId, {
                align: 'start',
                offset: gap,
            }) ?? false
        );
    }

    function scrollToBottom() {
        revealLatestContent('smooth');
    }

    watch(firstRowKey, () => {
        automaticReadingKey.value = undefined;
        userPausedOutput.value = false;
        resetNavigation();
    });
    watch(navigationMessageId, scheduleNavigationMeasure);

    watch(conversationMessages, async (messages, previousMessages) => {
        const newLength = messages.length;
        const oldLength = previousMessages.length;
        if (newLength === 0 && oldLength > 0) {
            showScrollToBottom.value = false;
            await nextTick();
            refreshScrollToBottomVisibility();
            return;
        }

        if (newLength <= oldLength) return;

        const previousIds = new Set(previousMessages.map((message) => message.id));
        const latestAppendedUserMessage = [...messages]
            .reverse()
            .find((message) => message.role === 'user' && !previousIds.has(message.id));

        if (latestAppendedUserMessage && !latestAppendedUserMessage.pendingDelivery) {
            // A manual pause belongs to the turn that was being read. A new
            // submitted prompt starts a fresh turn and should reveal its output.
            userPausedOutput.value = false;
            automaticReadingKey.value = undefined;
        }

        await nextTick();

        if (followsOutput.value) {
            if (
                latestAppendedUserMessage &&
                (outputScrollBehavior.value === 'follow_output' ||
                    !latestAppendedUserMessage.pendingDelivery)
            ) {
                revealLatestContent();
            }
            return;
        }

        if (
            outputScrollBehavior.value === 'jump_to_top' &&
            latestAppendedUserMessage &&
            !latestAppendedUserMessage.pendingDelivery
        ) {
            scrollToUserMessageTop(latestAppendedUserMessage.id);
        }

        refreshScrollToBottomVisibility();
    });

    watch(
        outputScrollBehavior,
        async (mode) => {
            if (mode !== 'auto') {
                automaticReadingKey.value = undefined;
                userPausedOutput.value = false;
                setReadingScrollRoom(0);
                if (navigationTarget.value && 'replyKey' in navigationTarget.value) {
                    cancelNavigation();
                }
            }
            await nextTick();
            if (followsOutput.value) {
                revealLatestContent();
                return;
            }
            refreshScrollToBottomVisibility();
        },
        { immediate: true }
    );

    onMounted(async () => {
        scrollViewport.value = conversationScroller.value?.getViewportElement() ?? null;
        scrollViewport.value?.addEventListener('scrollend', handleNavigationScrollEnd);
        scrollViewport.value?.addEventListener('scroll', handleNavigationScroll, {
            passive: true,
        });
        await settingsStore.initialize();
        await nextTick();
        if (followsOutput.value) {
            conversationScroller.value?.scrollToEnd('auto');
            return;
        }
        refreshScrollToBottomVisibility();
    });

    onBeforeUnmount(() => {
        resetNavigation();
        scrollViewport.value?.removeEventListener('scrollend', handleNavigationScrollEnd);
        scrollViewport.value?.removeEventListener('scroll', handleNavigationScroll);
    });
</script>

<style scoped>
    /* Reserve a scroll range without increasing the measured conversation height. */
    :deep(.reading-viewport)::after {
        content: '';
        display: block;
        height: var(--reading-scroll-room, 0);
        pointer-events: none;
    }

    .queue-message-item--sortable :deep([data-queue-drag-handle]) {
        cursor: grab;
        user-select: none;
    }

    .queue-message-item--sortable :deep([data-queue-drag-handle] .user-text) {
        user-select: none;
    }

    .queue-message-item--sortable :deep([data-queue-drag-handle]):active {
        cursor: grabbing;
    }

    .scroll-fade-overlay {
        background: linear-gradient(to bottom, transparent, var(--color-search-surface));
    }
</style>
