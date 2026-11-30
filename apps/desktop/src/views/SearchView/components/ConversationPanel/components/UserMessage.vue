<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<template>
    <div
        class="mb-4 flex flex-col items-end"
        @pointerdown="actionsFocused = false"
        @pointerleave="actionsHovered = false"
        @focusin="handleFocusIn"
        @focusout="handleFocusOut"
        @touchstart.passive="refreshTime"
    >
        <div
            v-if="files.length || images.length"
            class="mb-1 flex w-fit max-w-4/5 flex-col items-end gap-2 font-serif"
            @pointerenter="handlePointerEnter"
        >
            <AttachmentStack v-if="files.length" :items="files" />
            <AttachmentImages v-if="images.length" :items="images" />
        </div>
        <div
            v-if="inlineParts.length || isQueued"
            :class="[
                'max-w-4/5 rounded-message-bubble rounded-ee-message-tail px-4 py-2 break-words',
                isQueued
                    ? 'border border-dashed border-message-muted bg-transparent'
                    : 'bg-message-bubble',
            ]"
            data-testid="user-message-bubble"
            :data-pending-delivery="message.pendingDelivery"
            :data-editing="isEditing ? 'true' : undefined"
            :data-queue-drag-handle="isQueued ? '' : undefined"
            @pointerenter="handlePointerEnter"
        >
            <div class="font-serif text-reading leading-relaxed">
                <!-- 文本内容 -->
                <div
                    v-if="inlineParts.length"
                    ref="textElement"
                    :class="[
                        'user-text whitespace-pre-wrap select-text',
                        isQueued && !isEditing ? 'text-message-muted' : 'text-message-foreground',
                        !isExpanded ? 'line-clamp-6' : '',
                    ]"
                    :data-collapsed="!isExpanded && canCollapse ? 'true' : undefined"
                    data-no-i18n="true"
                    translate="no"
                >
                    <template v-for="(part, index) in inlineParts" :key="index">
                        <SkillLabel v-if="part.type === 'skill'" :name="part.name" />
                        <PrivacyAnnotatedText
                            v-else
                            :text="part.text"
                            :offset="part.offset"
                            :annotations="privacyAnnotations"
                        />
                    </template>
                </div>

                <Button
                    v-if="canCollapse"
                    variant="link"
                    size="sm"
                    data-testid="user-message-expand-toggle"
                    class="ms-auto mt-1 flex px-0 focus-visible:underline"
                    :aria-expanded="isExpanded"
                    @click="isExpanded = !isExpanded"
                >
                    {{
                        isExpanded
                            ? t('conversation.message.collapse')
                            : t('conversation.message.expandMore')
                    }}
                </Button>
            </div>
        </div>

        <div
            v-if="isQueued"
            data-testid="pending-message-actions"
            class="mt-1 flex items-center gap-1 text-caption text-message-muted"
        >
            <template v-if="isEditing">
                <span data-testid="pending-message-edit-status" class="px-1">
                    {{ t('conversation.pendingMessage.editing') }}
                </span>
                <button
                    type="button"
                    data-testid="pending-message-cancel-edit"
                    class="flex h-7 items-center px-1 transition-colors hover:text-text-primary"
                    @click="emit('cancelEdit', message.id)"
                >
                    {{ t('conversation.pendingMessage.cancelEdit') }}
                </button>
            </template>
            <template v-else>
                <Tooltip as-child :text="t('conversation.pendingMessage.sendNow')">
                    <button
                        type="button"
                        data-testid="pending-message-send-now"
                        class="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:text-text-primary disabled:pointer-events-none disabled:opacity-40"
                        :disabled="actionsDisabled"
                        :aria-label="t('conversation.pendingMessage.sendNow')"
                        @click="emit('sendNow', message.id)"
                    >
                        <AppIcon name="arrow-big-up" class="h-3.5 w-3.5" />
                    </button>
                </Tooltip>
                <Tooltip as-child :text="t('conversation.pendingMessage.edit')">
                    <button
                        type="button"
                        data-testid="pending-message-edit"
                        class="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:text-text-primary disabled:pointer-events-none disabled:opacity-40"
                        :disabled="actionsDisabled"
                        :aria-label="t('conversation.pendingMessage.edit')"
                        @click="emit('edit', message.id)"
                    >
                        <AppIcon name="edit" class="h-3.5 w-3.5" />
                    </button>
                </Tooltip>
                <Tooltip as-child :text="t('conversation.pendingMessage.remove')">
                    <button
                        type="button"
                        data-testid="pending-message-remove"
                        class="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:text-text-primary disabled:pointer-events-none disabled:opacity-40"
                        :disabled="actionsDisabled"
                        :aria-label="t('conversation.pendingMessage.remove')"
                        @click="emit('remove', message.id)"
                    >
                        <AppIcon name="x" class="h-3.5 w-3.5" />
                    </button>
                </Tooltip>
            </template>
        </div>

        <motion.div
            v-if="!isQueued && (inlineParts.length || attachmentItems.length)"
            data-slot="user-message-actions"
            class="mt-1 flex h-7 items-center gap-1 font-serif text-caption text-message-action"
            :initial="false"
            :animate="{ opacity: actionsVisible ? 1 : 0 }"
            :transition="transitions.quick"
            @pointerenter="handlePointerEnter"
        >
            <Tooltip
                v-if="dateTime"
                v-model:open="timeTooltipOpen"
                as-child
                :text="fullTime"
                disable-closing-trigger
            >
                <time
                    :datetime="dateTime"
                    tabindex="0"
                    class="cursor-default rounded-control px-1 tabular-nums outline-none focus-visible:text-message-action-hover"
                    @click="handleTimeClick"
                >
                    {{ shortTime }}
                </time>
            </Tooltip>
            <CopyButton
                v-if="message.content"
                appearance="message"
                :copy="handleCopy"
                :copy-label="t('assistant.action.copyMessage')"
                :copied-label="t('common.copied')"
                icon-class="size-3.5"
            />
        </motion.div>
    </div>
</template>

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import PrivacyAnnotatedText from '@components/PrivacyAnnotatedText.vue';
    import SkillLabel from '@components/SkillLabel.vue';
    import AttachmentImages from '@components/ui/attachment/AttachmentImages.vue';
    import AttachmentStack from '@components/ui/attachment/AttachmentStack.vue';
    import { Button } from '@components/ui/button';
    import { CopyButton } from '@components/ui/copy-button';
    import { Tooltip } from '@components/ui/tooltip';
    import { useMotion } from '@composables/useMotion';
    import { motion } from 'motion-v';
    import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';

    import type { SessionMessage } from '@/app/api/agent/history';
    import { log } from '@/app/api/diagnostics';
    import { writeClipboardText } from '@/app/api/windows/clipboard';
    import { notify } from '@/app/api/windows/notifications';
    import { usePrivacyAnnotations } from '@/composables/usePrivacyAnnotations';
    import { t } from '@/i18n';
    import { formatDateTime, formatMessageTime } from '@/i18n/format';
    import { usePrivacyStore } from '@/stores/privacy';

    import { buildUserMessageInlineParts } from './userMessageParts';

    /** Lines a collapsed user message keeps before the expand control. */
    const COLLAPSED_LINE_COUNT = 6;
    /** Long single-paragraph fallback when no layout metrics are available. */
    const COLLAPSIBLE_CHARACTER_THRESHOLD = 600;

    interface Props {
        message: SessionMessage;
        editing?: boolean;
        actionsDisabled?: boolean;
    }

    const props = defineProps<Props>();
    const settings = usePrivacyStore();
    const displayText = computed(() => props.message.inputSnapshot?.text ?? props.message.content);
    const privacyMessageId = computed(() => {
        if (props.message.sourceMessageId) return props.message.sourceMessageId;
        const stored = /^user-(\d+)$/.exec(props.message.id);
        return stored ? Number(stored[1]) : undefined;
    });
    const reviewedAnnotations = usePrivacyAnnotations(privacyMessageId, displayText);
    const privacyAnnotations = computed(() =>
        settings.privacyFilterSettings.enabled ? reviewedAnnotations.value : []
    );

    const { transitions } = useMotion();
    const actionsHovered = ref(false);
    const actionsFocused = ref(false);
    const timeTooltipOpen = ref(false);
    const actionsVisible = computed(() => actionsHovered.value || actionsFocused.value);
    const displayDate = ref(new Date());
    const shortTime = computed(() => formatMessageTime(props.message.timestamp, displayDate.value));
    const fullTime = computed(() => formatDateTime(props.message.timestamp));
    const dateTime = computed(() => {
        const date = new Date(props.message.timestamp);
        return Number.isNaN(date.getTime()) ? '' : date.toISOString();
    });

    function refreshTime() {
        displayDate.value = new Date();
    }

    function handlePointerEnter(event: PointerEvent) {
        refreshTime();
        if (event.pointerType !== 'touch') actionsHovered.value = true;
    }

    function handleFocusIn(event: FocusEvent) {
        refreshTime();
        actionsFocused.value =
            event.target instanceof HTMLElement && event.target.matches(':focus-visible');
    }

    function handleFocusOut(event: FocusEvent) {
        actionsFocused.value = (event.currentTarget as HTMLElement).contains(
            event.relatedTarget as Node | null
        );
    }

    function handleTimeClick(event: MouseEvent) {
        if ('pointerType' in event && event.pointerType === 'touch') {
            timeTooltipOpen.value = true;
        }
    }

    const attachmentItems = computed(() =>
        (props.message.attachments ?? []).map((attachment) => ({
            ...attachment,
            name:
                attachment.name ||
                t(
                    attachment.type === 'image'
                        ? 'conversation.attachment.unnamedImage'
                        : 'conversation.attachment.unnamedFile'
                ),
        }))
    );
    const files = computed(() =>
        attachmentItems.value.filter((item) => item.type === 'file' || !item.preview)
    );
    const images = computed(() =>
        attachmentItems.value.filter((item) => item.type === 'image' && Boolean(item.preview))
    );

    const emit = defineEmits<{
        sendNow: [messageId: string];
        edit: [messageId: string];
        remove: [messageId: string];
        cancelEdit: [messageId: string];
    }>();

    const isQueued = computed(() => props.message.pendingDelivery === 'queue');
    const isEditing = computed(() => isQueued.value && props.editing === true);
    const isExpanded = ref(false);

    /**
     * Start from the text shape so the control is correct on the first paint
     * and before any layout exists; the mounted measurement then corrects it
     * for the real bubble width. The character fallback covers one very long
     * paragraph, which has no newlines but still wraps well past six lines.
     */
    function estimateCollapsible(content: string): boolean {
        return (
            content.split('\n').length > COLLAPSED_LINE_COUNT ||
            content.length > COLLAPSIBLE_CHARACTER_THRESHOLD
        );
    }

    const canCollapse = ref(estimateCollapsible(props.message.content));
    const textElement = ref<HTMLElement | null>(null);
    let clearPendingCollapse = false;
    let resizeObserver: ResizeObserver | null = null;

    /**
     * A clamped element still reports the full content height through
     * scrollHeight, which makes this a direct overflow check instead of a
     * character-count guess. While expanded the two heights match, so keep the
     * previous result and do not hide the collapse control.
     *
     * Layout engines used by tests report no box metrics at all, so leave the
     * text-based estimate in place rather than clearing it.
     */
    function measureOverflow() {
        const element = textElement.value;
        if (!element || isExpanded.value) return;
        if (element.clientHeight === 0 && element.scrollHeight === 0) return;
        canCollapse.value = element.scrollHeight > element.clientHeight + 1;
    }

    function scheduleMeasure() {
        void nextTick(() => {
            if (clearPendingCollapse) {
                clearPendingCollapse = false;
                isExpanded.value = false;
            }
            measureOverflow();
        });
    }

    watch(
        () => props.message.id,
        () => {
            clearPendingCollapse = true;
            canCollapse.value = estimateCollapsible(props.message.content);
            scheduleMeasure();
        }
    );
    watch(
        () => props.message.content,
        (content) => {
            isExpanded.value = false;
            canCollapse.value = estimateCollapsible(content);
            scheduleMeasure();
        }
    );

    function handleWindowResize() {
        measureOverflow();
    }

    function observeTextElement(element: HTMLElement | null) {
        resizeObserver?.disconnect();
        resizeObserver = null;
        if (!element || typeof ResizeObserver === 'undefined') {
            return;
        }
        resizeObserver = new ResizeObserver(measureOverflow);
        resizeObserver.observe(element);
    }

    onMounted(() => {
        scheduleMeasure();
        window.addEventListener('resize', handleWindowResize);
        observeTextElement(textElement.value);
    });

    // Content can arrive before the element has its final width; measure again
    // once the wrapped text has actually been painted.
    watch(
        () => textElement.value,
        (element) => {
            observeTextElement(element);
            if (element) {
                scheduleMeasure();
            }
        },
        { flush: 'post' }
    );

    onUnmounted(() => {
        window.removeEventListener('resize', handleWindowResize);
        resizeObserver?.disconnect();
        resizeObserver = null;
    });

    const inlineParts = computed(() => {
        let offset = 0;
        return buildUserMessageInlineParts(props.message.content, props.message.inputSnapshot).map(
            (part) => {
                if (part.type !== 'text') return part;
                const result = { ...part, offset };
                offset += part.text.length;
                return result;
            }
        );
    });

    async function handleCopy(): Promise<boolean> {
        try {
            await writeClipboardText(props.message.content);
            notify({ title: 'TouchAI', body: t('notification.copy.copiedToClipboard') });
            return true;
        } catch (error) {
            log.error('[UserMessage] Failed to copy:', error);
            notify({ title: 'TouchAI', body: t('common.copyFailed') });
            return false;
        }
    }
</script>

<style scoped>
    @media (hover: none) {
        [data-slot='user-message-actions'] {
            opacity: 1 !important;
        }
    }

    .user-text[data-collapsed='true'] {
        mask-image: linear-gradient(to bottom, currentColor calc(100% - 2lh), transparent);
    }

    .user-text::selection {
        background-color: var(--color-message-selection);
        color: inherit;
    }
</style>
