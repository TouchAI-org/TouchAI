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
        <p
            v-if="part.type === 'text' && part.presentation === 'plain'"
            class="whitespace-pre-wrap"
            data-testid="miniapp-result"
        >
            {{ part.content }}
        </p>
        <template v-if="part.type === 'text' && part.presentation !== 'plain'">
            <template v-for="segment in textSegments" :key="segment.id">
                <MarkdownContent
                    v-if="segment.type === 'markdown'"
                    :content="segment.content"
                    :privacy-annotations="segment.privacyAnnotations"
                    :final="!isStreaming"
                />
                <OpenUIReply
                    v-else-if="segment.type === 'openui'"
                    :response="segment.content"
                    :is-streaming="isStreaming"
                />
                <template v-else-if="!isStreaming">
                    <VisualArtifactFrame :html="segment.content" />
                    <MiniappArtifactSave :html="segment.content" />
                </template>
            </template>
        </template>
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
        <MiniappConversation v-else-if="part.type === 'miniapp'" :part="part" />
        <template v-else-if="part.type === 'widget' && !isStreaming">
            <VisualArtifactFrame
                :html="parseLegacyArtifactContent(part.widget.html)"
                :title="part.widget.title"
            />
            <MiniappArtifactSave
                :html="parseLegacyArtifactContent(part.widget.html)"
                :title="part.widget.title"
            />
        </template>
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
    import MiniappArtifactSave from '@components/MiniappArtifactSave.vue';
    import MiniappConversation from '@components/MiniappConversation.vue';
    import StatusDivider from '@components/ui/status-divider/StatusDivider.vue';
    import { computed } from 'vue';

    import { tt } from '@/i18n';
    import {
        parseLegacyArtifactContent,
        parseVisualReplySegments,
    } from '@/utils/visualReply/protocol';

    import GeneratedImage from '../../GeneratedImage.vue';
    import GeneratedImageGrid from './GeneratedImageGrid.vue';
    import type { RenderedMessagePart } from './messageParts';
    import OpenUIReply from './OpenUIReply.vue';
    import ReasoningBlock from './ReasoningBlock.vue';
    import ToolApprovalHistoryCard from './ToolApprovalHistoryCard.vue';
    import ToolCallItem from './ToolCallItem.vue';
    import UserMessage from './UserMessage.vue';
    import VisualArtifactFrame from './VisualArtifactFrame.vue';

    const props = defineProps<{
        parts: RenderedMessagePart[];
        isStreaming: boolean;
        gallery?: import('@/app/api/models/operations').ModelAssetReference[];
    }>();
    defineEmits<{ retryImage: [] }>();

    type ImagePart = Extract<RenderedMessagePart, { type: 'image' }>;
    const part = computed(() => props.parts[0]!);
    const imageParts = computed(() => props.parts as ImagePart[]);
    const textSegments = computed(() => {
        const current = part.value;
        if (current.type !== 'text' || current.presentation === 'plain') return [];

        return parseVisualReplySegments(current.content).map((segment) => {
            const start =
                segment.type === 'markdown' ? Number(segment.id.slice('markdown-'.length)) : 0;
            const end = start + segment.content.length;
            const privacyAnnotations =
                segment.type !== 'markdown'
                    ? []
                    : current.privacyAnnotations
                          .filter(
                              (annotation) => annotation.start >= start && annotation.end <= end
                          )
                          .map((annotation) => ({
                              ...annotation,
                              start: annotation.start - start,
                              end: annotation.end - start,
                          }));
            return { ...segment, privacyAnnotations };
        });
    });
    const isImageGroup = computed(
        () => props.parts.length > 1 && props.parts.every((item) => item.type === 'image')
    );
</script>
