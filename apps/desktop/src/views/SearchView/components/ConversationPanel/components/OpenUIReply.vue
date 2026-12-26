<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->

<template>
    <div class="openui-reply max-w-full min-w-0 break-words" data-testid="openui-reply">
        <OpenUIRenderer
            :response="response"
            :library="visualReplyLibrary"
            :is-streaming="isStreaming"
            :on-action="handleAction"
            :on-error="handleError"
        />
        <EmptyState
            v-if="hasError"
            size="inline"
            type="error"
            :title="t('visualReply.frame.invalid')"
        />
    </div>
</template>

<script setup lang="ts">
    import {
        type ActionEvent,
        BuiltinActionType,
        type OpenUIError,
        Renderer as OpenUIRenderer,
    } from '@openuidev/vue-lang';
    import { ref, watch } from 'vue';

    import { log } from '@/app/api/diagnostics';
    import EmptyState from '@/components/EmptyState.vue';
    import {
        dispatchVisualReplyLink,
        dispatchVisualReplyPrompt,
    } from '@/components/visualReply/bridge';
    import { visualReplyLibrary, visualReplyParser } from '@/components/visualReply/library';
    import { t } from '@/i18n';

    const props = defineProps<{ response: string; isStreaming: boolean }>();
    const hasError = ref(false);

    watch(
        () => props.response,
        (response) => {
            hasError.value = false;
            if (props.isStreaming) return;
            const result = visualReplyParser.parse(response);
            hasError.value = result.meta.errors.length > 0;
            if (hasError.value) log.warn('[OpenUIReply] Visual response could not be parsed');
        },
        { immediate: true, flush: 'sync' }
    );

    async function handleAction(event: ActionEvent): Promise<void> {
        if (event.type === BuiltinActionType.ContinueConversation) {
            dispatchVisualReplyPrompt(event.humanFriendlyMessage);
            return;
        }

        if (event.type === BuiltinActionType.OpenUrl) {
            dispatchVisualReplyLink(event.params.url);
            return;
        }
    }

    function handleError(errors: OpenUIError[]): void {
        hasError.value = errors.length > 0;
        if (hasError.value) log.warn('[OpenUIReply] Visual response rendering failed');
    }
</script>
