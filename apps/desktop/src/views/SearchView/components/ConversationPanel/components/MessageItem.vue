<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->

<template>
    <UserMessage
        v-if="message.role === 'user'"
        :message="message"
        :editing="editing"
        :actions-disabled="actionsDisabled"
        :sortable="sortable"
        @send-now="emit('pendingAction', 'sendNow', $event)"
        @edit="emit('pendingAction', 'edit', $event)"
        @remove="emit('pendingAction', 'remove', $event)"
        @cancel-edit="emit('pendingAction', 'cancelEdit', $event)"
    />
    <AssistantMessage
        v-else
        :message="message"
        @regenerate="(messageId: string) => emit('regenerate', messageId)"
        @answer-phase-change="(messageId, reading) => emit('answerPhaseChange', messageId, reading)"
    />
</template>

<script setup lang="ts">
    import type { SessionMessage } from '@/app/api/agent/history';

    import AssistantMessage from './AssistantMessage.vue';
    import UserMessage from './UserMessage.vue';

    interface Props {
        message: SessionMessage;
        editing?: boolean;
        actionsDisabled?: boolean;
        sortable?: boolean;
    }

    defineProps<Props>();

    const emit = defineEmits<{
        regenerate: [messageId: string];
        answerPhaseChange: [messageId: string, reading: boolean];
        pendingAction: [action: 'sendNow' | 'edit' | 'remove' | 'cancelEdit', messageId: string];
    }>();
</script>
