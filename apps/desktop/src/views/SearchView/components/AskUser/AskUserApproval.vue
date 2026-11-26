<script setup lang="ts">
    import { onMounted, ref, useId } from 'vue';

    import type { ToolApprovalDecisionRequest } from '@/app/api/tools/decisions';
    import { Button } from '@/components/ui/button';
    import { CodeBlock } from '@/components/ui/code-block';
    import { CodeSurface } from '@/components/ui/code-surface';
    import { t } from '@/i18n';

    const props = defineProps<{
        request: ToolApprovalDecisionRequest;
        requestId: string;
        armed: boolean;
    }>();
    const emit = defineEmits<{ decide: [requestId: string, approved: boolean] }>();
    const root = ref<HTMLElement | null>(null);
    const titleId = useId();
    const descriptionId = useId();
    let decided = false;

    function decide(approved: boolean) {
        if (decided || (approved && !props.armed)) return;
        decided = true;
        emit('decide', props.requestId, approved);
    }

    function handleKey(event: KeyboardEvent) {
        if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
        if (!['Enter', 'Escape', ' '].includes(event.key)) return;
        event.stopPropagation();
        if (event.repeat) {
            event.preventDefault();
            return;
        }
        if (event.key === 'Escape') {
            event.preventDefault();
            decide(false);
        } else if (event.key === 'Enter' && event.target === root.value) {
            event.preventDefault();
            decide(true);
        }
    }

    onMounted(() => root.value?.focus({ preventScroll: true }));
</script>

<template>
    <div
        ref="root"
        role="alertdialog"
        tabindex="-1"
        :aria-labelledby="titleId"
        :aria-describedby="request.description || request.reason ? descriptionId : undefined"
        class="floating-card overflow-hidden font-serif outline-none"
        @keydown="handleKey"
    >
        <div class="flex flex-col gap-1 px-4 pt-3 pb-3">
            <h3 :id="titleId" class="text-compact font-medium text-text-heading">
                {{ request.title || t('askUser.approval.fallbackTitle') }}
            </h3>
            <p
                v-if="request.description || request.reason"
                :id="descriptionId"
                class="text-xs leading-relaxed text-text-secondary"
            >
                {{ request.description?.trim() || request.reason?.trim() }}
            </p>
        </div>
        <CodeBlock v-if="request.command" variant="flush">
            <CodeSurface variant="plain" scrollable :text="request.command" />
        </CodeBlock>
        <div class="flex justify-end gap-2 px-4 py-3">
            <Button variant="chrome" size="sm" data-action="reject" @click="decide(false)">
                {{ request.rejectLabel || t('askUser.approval.reject') }}
                <kbd aria-hidden="true" class="font-sans text-caption">Esc</kbd>
            </Button>
            <Button
                variant="primary"
                size="sm"
                data-action="approve"
                :disabled="!armed"
                @click="decide(true)"
            >
                {{ request.approveLabel || t('askUser.approval.approve') }}
                <kbd aria-hidden="true" class="font-sans text-caption">↵</kbd>
            </Button>
        </div>
    </div>
</template>
