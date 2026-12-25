<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { ShortcutButton } from '@components/ui/button';
    import { computed, inject, onBeforeUnmount, onMounted, ref } from 'vue';

    import { imagePreviewBoundaryKey } from '@/components/ui/image-preview/useImagePreview';
    import {
        createDefaultSearchKeybindings,
        type SearchKeybindingActionId,
        type SearchKeybindings,
    } from '@/config/searchKeybindings';
    import { SEARCH_SHORTCUT_REVEAL_DELAY_MS } from '@/config/searchWindow';
    import { t } from '@/i18n';
    import { formatShortcutForDisplay, isMacPlatform } from '@/utils/shortcuts';

    defineOptions({
        name: 'SearchConversationToolbar',
    });

    interface Props {
        isPinned: boolean;
        keepVisibleOnBlur?: boolean;
        isMaximized?: boolean;
        historyOpen: boolean;
        previewOpen?: boolean;
        canPin?: boolean;
        disabled?: boolean;
        keybindings?: SearchKeybindings;
        startDragging: (event: MouseEvent) => Promise<void>;
    }

    const props = withDefaults(defineProps<Props>(), {
        keepVisibleOnBlur: false,
        canPin: true,
        disabled: false,
        previewOpen: false,
        keybindings: createDefaultSearchKeybindings,
    });

    const emit = defineEmits<{
        pinChange: [isPinned: boolean];
        keepVisibleOnBlurChange: [keepVisibleOnBlur: boolean];
        maximizeToggle: [];
        newSession: [];
        historyOpenChange: [payload: { open: boolean; anchorElement: HTMLElement | null }];
        historyPrefetch: [anchorElement: HTMLElement | null];
        wheel: [deltaY: number];
        dragStart: [];
        dragEnd: [];
        shortcutsRevealChange: [revealed: boolean];
    }>();

    const historyAnchorRef = ref<HTMLElement | null>(null);
    const previewBoundary = inject(imagePreviewBoundaryKey, null);
    const previewControlsTarget = computed(() => previewBoundary?.controlsTarget?.value ?? null);
    const windowControlsVariant = computed(() =>
        props.previewOpen && previewControlsTarget.value ? 'overlay' : 'chrome'
    );
    const shortcutsRevealed = ref(false);
    let shortcutRevealTimer: ReturnType<typeof setTimeout> | undefined;

    function shortcutLabel(action: SearchKeybindingActionId) {
        const binding = props.keybindings[action];
        return binding ? formatShortcutForDisplay(binding) : '';
    }

    function handleModifier(event: KeyboardEvent) {
        const held = event.ctrlKey || (isMacPlatform() && event.metaKey);
        if (!held) {
            resetShortcuts();
            return;
        }
        if (shortcutsRevealed.value || shortcutRevealTimer !== undefined) return;
        shortcutRevealTimer = setTimeout(() => {
            shortcutRevealTimer = undefined;
            shortcutsRevealed.value = true;
            emit('shortcutsRevealChange', true);
        }, SEARCH_SHORTCUT_REVEAL_DELAY_MS);
    }

    function resetShortcuts() {
        if (shortcutRevealTimer !== undefined) {
            clearTimeout(shortcutRevealTimer);
            shortcutRevealTimer = undefined;
        }
        shortcutsRevealed.value = false;
        emit('shortcutsRevealChange', false);
    }

    function handleVisibilityChange() {
        if (document.hidden) resetShortcuts();
    }

    onMounted(() => {
        window.addEventListener('keydown', handleModifier, true);
        window.addEventListener('keyup', handleModifier, true);
        window.addEventListener('blur', resetShortcuts);
        document.addEventListener('visibilitychange', handleVisibilityChange);
    });
    onBeforeUnmount(() => {
        resetShortcuts();
        window.removeEventListener('keydown', handleModifier, true);
        window.removeEventListener('keyup', handleModifier, true);
        window.removeEventListener('blur', resetShortcuts);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
    });

    function togglePinned() {
        emit('pinChange', !props.isPinned);
    }

    function toggleKeepVisibleOnBlur() {
        emit('keepVisibleOnBlurChange', !props.keepVisibleOnBlur);
    }

    function toggleMaximized() {
        if (props.disabled) {
            return;
        }

        emit('maximizeToggle');
    }

    function handleNewSession() {
        if (props.disabled || props.previewOpen) {
            return;
        }

        emit('newSession');
    }

    function toggleHistory() {
        if (props.disabled || props.previewOpen) {
            return;
        }

        emit('historyOpenChange', {
            open: !props.historyOpen,
            anchorElement: historyAnchorRef.value,
        });
    }

    function handleHistoryPrefetch() {
        if (props.disabled || props.previewOpen) {
            return;
        }

        emit('historyPrefetch', historyAnchorRef.value);
    }

    async function handleToolbarDragMouseDown(event: MouseEvent) {
        if (event.button !== 0) {
            return;
        }

        const target = event.target as HTMLElement | null;
        if (target?.closest('[data-drag-exclude="true"]')) {
            return;
        }

        emit('dragStart');
        try {
            await props.startDragging(event);
        } finally {
            emit('dragEnd');
        }
    }

    function getHistoryAnchor() {
        return historyAnchorRef.value;
    }

    defineExpose({
        getHistoryAnchor,
    });
</script>

<template>
    <div
        class="toolbar-fade-overlay @container absolute inset-x-0 top-0 z-100 flex h-12 cursor-default items-start justify-between gap-4 px-4.5 pt-2.5"
        :class="previewOpen ? 'pointer-events-none' : 'pointer-events-auto'"
        :inert="previewOpen ? true : undefined"
        @mousedown="handleToolbarDragMouseDown"
        @wheel.passive="emit('wheel', $event.deltaY)"
    >
        <div class="flex max-w-1/2 min-w-0 items-center gap-1 @max-xl:max-w-none @max-xl:gap-0.5">
            <ShortcutButton
                :revealed="shortcutsRevealed"
                :shortcut="shortcutLabel('search.session.new')"
                :disabled="disabled"
                :aria-label="t('conversation.toolbar.newSession')"
                data-drag-exclude="true"
                @mousedown.stop
                @click.stop="handleNewSession"
            >
                <AppIcon name="new-session" class="size-4" />
            </ShortcutButton>

            <div
                ref="historyAnchorRef"
                class="relative flex min-w-7"
                data-drag-exclude="true"
                data-history-trigger="true"
            >
                <ShortcutButton
                    :revealed="shortcutsRevealed"
                    :shortcut="shortcutLabel('search.history.open')"
                    :disabled="disabled"
                    :aria-label="t('conversation.toolbar.openHistory')"
                    :aria-expanded="historyOpen"
                    data-drag-exclude="true"
                    data-history-trigger="true"
                    @mousedown.stop
                    @mouseenter="handleHistoryPrefetch"
                    @click.stop="toggleHistory"
                >
                    <AppIcon name="chat-history" class="size-4" />
                </ShortcutButton>
            </div>
        </div>
        <Teleport
            :to="previewControlsTarget ?? 'body'"
            :disabled="!previewOpen || !previewControlsTarget"
        >
            <div
                class="ml-auto flex max-w-1/2 min-w-0 items-center gap-1 @max-xl:max-w-none @max-xl:gap-0.5"
            >
                <ShortcutButton
                    expand="left"
                    :variant="windowControlsVariant"
                    :revealed="shortcutsRevealed"
                    :shortcut="shortcutLabel('search.window.maximize')"
                    :disabled="disabled"
                    :aria-label="
                        isMaximized
                            ? t('conversation.toolbar.restoreWindow')
                            : t('conversation.toolbar.maximizeWindow')
                    "
                    :aria-pressed="isMaximized"
                    data-drag-exclude="true"
                    @mousedown.stop
                    @click.stop="toggleMaximized"
                >
                    <AppIcon :name="isMaximized ? 'restore' : 'maximize'" class="size-4" />
                </ShortcutButton>

                <ShortcutButton
                    v-if="canPin"
                    expand="left"
                    emphasize-pressed
                    :variant="windowControlsVariant"
                    :revealed="shortcutsRevealed"
                    :shortcut="shortcutLabel('search.window.pin')"
                    :aria-label="t('conversation.toolbar.pinWindow')"
                    :aria-pressed="isPinned"
                    data-drag-exclude="true"
                    @mousedown.stop
                    @click.stop="togglePinned"
                >
                    <AppIcon name="pin" class="size-4" />
                </ShortcutButton>

                <ShortcutButton
                    v-if="canPin"
                    expand="left"
                    emphasize-pressed
                    :variant="windowControlsVariant"
                    :revealed="shortcutsRevealed"
                    :shortcut="shortcutLabel('search.window.keepVisibleOnBlur')"
                    :aria-label="t('conversation.toolbar.keepVisibleOnBlur')"
                    :aria-pressed="keepVisibleOnBlur"
                    data-drag-exclude="true"
                    @mousedown.stop
                    @click.stop="toggleKeepVisibleOnBlur"
                >
                    <AppIcon name="lock" class="size-4" />
                </ShortcutButton>
            </div>
        </Teleport>
    </div>
</template>
<style scoped>
    /*
     * The fade keeps the search surface opaque through the first 80% of the toolbar and only
     * then turns transparent, so the toolbar's own controls never sit on a half-faded edge.
     */
    .toolbar-fade-overlay {
        background: linear-gradient(to bottom, var(--color-search-surface) 80%, transparent);
    }
</style>
