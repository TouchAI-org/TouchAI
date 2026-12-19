<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<template>
    <GeneratedImageGrid
        v-if="isImageGroup"
        :parts="imageParts"
        :gallery="gallery"
        :is-streaming="isStreaming"
        @retry-image="$emit('retryImage')"
    />
    <template v-else>
        <UserMessage
            v-if="part.type === 'user_message'"
            :message="part"
            :data-message-id="part.id"
            :data-message-scroller-item="part.id"
        />
        <ReasoningBlock
            v-else-if="part.type === 'reasoning'"
            :content="part.content"
            :is-streaming="part.isStreaming"
            :started-at="part.startedAt"
            :ended-at="part.endedAt"
        />
        <MarkdownContent
            v-else-if="part.type === 'text'"
            :content="part.content"
            :privacy-annotations="part.privacyAnnotations"
            :final="!isStreaming"
            :streaming="part.isStreaming"
        />
        <GeneratedImage
            v-else-if="part.type === 'image'"
            :asset="part.asset"
            :status="part.status"
            :status-text="part.statusText"
            :gallery="gallery"
            :gallery-index="part.galleryIndex"
            :live="isStreaming"
            @retry="$emit('retryImage')"
        />
        <ToolCallItem
            v-else-if="part.type === 'tool_call'"
            :tool-call="part.toolCall"
            :live="isStreaming"
        />
        <WidgetFrame v-else-if="part.type === 'widget'" :widget="part.widget" />
        <ToolApprovalHistoryCard v-else-if="part.type === 'approval'" :approval="part.approval" />
        <StatusDivider
            v-else-if="part.type === 'context_compaction'"
            icon="compress"
            :loading="isStreaming && part.state === 'compacting'"
            :label="tt(part.state === 'compacting' ? '正在压缩上下文' : '上下文已压缩')"
        />
    </template>
</template>

<script setup lang="ts">
    import MarkdownContent from '@components/MarkdownContent.vue';
    import StatusDivider from '@components/ui/status-divider/StatusDivider.vue';
    import { computed } from 'vue';

    import { tt } from '@/i18n';

    import GeneratedImage from '../../GeneratedImage.vue';
    import GeneratedImageGrid from './GeneratedImageGrid.vue';
    import type { RenderedMessagePart } from './messageParts';
    import ReasoningBlock from './ReasoningBlock.vue';
    import ToolApprovalHistoryCard from './ToolApprovalHistoryCard.vue';
    import ToolCallItem from './ToolCallItem.vue';
    import UserMessage from './UserMessage.vue';
    import WidgetFrame from './WidgetFrame.vue';

    const props = defineProps<{
        parts: RenderedMessagePart[];
        isStreaming: boolean;
        gallery?: import('@/app/api/models/operations').ModelAssetReference[];
    }>();
    defineEmits<{ retryImage: [] }>();

    type ImagePart = Extract<RenderedMessagePart, { type: 'image' }>;
    const part = computed(() => props.parts[0]!);
    const imageParts = computed(() => props.parts as ImagePart[]);
    const isImageGroup = computed(
        () => props.parts.length > 1 && props.parts.every((item) => item.type === 'image')
    );
</script>
