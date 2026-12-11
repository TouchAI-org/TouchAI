<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { useScrollFade } from '@composables/useScrollFade';
    import { onMounted, onUnmounted, ref, useId } from 'vue';

    import type { ToolApprovalDecisionRequest } from '@/app/api/tools/decisions';
    import { Button } from '@/components/ui/button';
    import { CodeBlock } from '@/components/ui/code-block';
    import { CodeSurface } from '@/components/ui/code-surface';
    import { t } from '@/i18n';

    import ApprovalWaitTime from './parts/ApprovalWaitTime.vue';
    import ShortcutChip from './parts/ShortcutChip.vue';

    const props = withDefaults(
        defineProps<{
            request: ToolApprovalDecisionRequest;
            requestId: string;
            createdAt: number;
            armed: boolean;
            maxHeight?: number;
        }>(),
        { maxHeight: undefined }
    );
    const emit = defineEmits<{ decide: [requestId: string, approved: boolean] }>();
    const root = ref<HTMLElement | null>(null);
    // The panel hides its scrollbar so the command keeps the same insets as the footer.
    const body = ref<HTMLElement | null>(null);
    const { scrollFadeStyle } = useScrollFade(body);
    const titleId = useId();
    const descriptionId = useId();
    let decided = false;

    function decide(approved: boolean) {
        if (decided || (approved && !props.armed)) return;
        decided = true;
        emit('decide', props.requestId, approved);
    }

    function ownsKeyFromGlobalScope(event: KeyboardEvent): boolean {
        const target = event.target;
        const interactiveTarget =
            target instanceof Element
                ? target.closest(
                      'button, input, textarea, select, a[href], [contenteditable]:not([contenteditable="false"]), [role="button"], [role="menuitem"], [role="option"]'
                  )
                : null;
        // The composer keeps focus while the approval owns its plain Enter.
        if (interactiveTarget) return interactiveTarget.matches('[data-composer-empty]');
        if (!(target instanceof HTMLElement) || target === root.value) return true;
        if (!root.value?.contains(target)) return true;

        return true;
    }

    function handleKey(event: KeyboardEvent) {
        if (
            event.defaultPrevented ||
            event.isComposing ||
            event.keyCode === 229 ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey
        )
            return;
        if (event.target instanceof Element && event.target.closest('[data-local-keyboard]'))
            return;
        if (!['Enter', 'Escape'].includes(event.key)) return;
        if (event.key === 'Enter' && (event.shiftKey || !ownsKeyFromGlobalScope(event))) return;

        event.stopPropagation();
        if (event.repeat) {
            event.preventDefault();
            return;
        }
        if (event.key === 'Escape') {
            event.preventDefault();
            decide(false);
        } else {
            event.preventDefault();
            decide(true);
        }
    }

    onMounted(() => {
        window.addEventListener('keydown', handleKey, true);
    });

    onUnmounted(() => {
        window.removeEventListener('keydown', handleKey, true);
    });
</script>

<template>
    <div
        ref="root"
        role="alertdialog"
        tabindex="-1"
        :aria-labelledby="titleId"
        :aria-describedby="request.description || request.reason ? descriptionId : undefined"
        class="composer-panel flex flex-col overflow-hidden font-serif outline-none"
        :style="{ maxHeight: maxHeight === undefined ? undefined : `${maxHeight}px` }"
    >
        <div
            ref="body"
            data-scrollbar="hidden"
            data-scroll-fade
            class="min-h-0 overflow-y-auto"
            :style="scrollFadeStyle"
        >
            <div class="flex items-start gap-3 px-6 pt-5 pb-4">
                <span
                    class="-my-1 flex size-8 shrink-0 items-center justify-center rounded-control-sm bg-surface-neutral-soft text-text-secondary"
                    aria-hidden="true"
                >
                    <AppIcon name="terminal" class="size-5" />
                </span>
                <div class="flex min-w-0 flex-1 flex-col gap-1">
                    <h3
                        :id="titleId"
                        class="text-reading leading-6 font-semibold text-text-heading"
                    >
                        {{ request.title || t('askUser.approval.fallbackTitle') }}
                    </h3>
                    <p
                        v-if="request.description || request.reason"
                        :id="descriptionId"
                        class="text-compact leading-relaxed text-text-secondary"
                    >
                        {{ request.description?.trim() || request.reason?.trim() }}
                    </p>
                </div>
            </div>
            <div v-if="request.command" class="px-6">
                <!-- One scroll owner: the panel body fades and scrolls, so the command
                     never opens a second bar inside itself. -->
                <CodeBlock variant="inset">
                    <CodeSurface variant="plain" :text="request.command" />
                </CodeBlock>
            </div>
        </div>
        <div class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-3 px-6 pt-4 pb-5">
            <ApprovalWaitTime :created-at="createdAt" />
            <div class="ml-auto flex shrink-0 items-center gap-2">
                <Button
                    variant="soft"
                    size="pill"
                    class="text-compact"
                    data-action="reject"
                    aria-keyshortcuts="Escape"
                    @click="decide(false)"
                >
                    {{ request.rejectLabel || t('askUser.approval.reject') }}
                    <ShortcutChip>Esc</ShortcutChip>
                </Button>
                <Button
                    variant="primary"
                    size="pill"
                    class="text-compact"
                    data-action="approve"
                    aria-keyshortcuts="Enter"
                    :disabled="!armed"
                    @click="decide(true)"
                >
                    {{ request.approveLabel || t('askUser.approval.approve') }}
                    <ShortcutChip tone="inverted">
                        <AppIcon name="enter" class="size-3.5" />
                    </ShortcutChip>
                </Button>
            </div>
        </div>
    </div>
</template>
