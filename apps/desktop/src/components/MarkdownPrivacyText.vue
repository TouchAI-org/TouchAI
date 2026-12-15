<script setup lang="ts">
    import { type CodeBlockNodeProps, InlineCodeNode, TextNode } from 'markstream-vue';
    import { computed, inject } from 'vue';

    import type { PrivacyReviewAnnotation } from '@/app/api/privacy';

    import { MARKDOWN_STREAM_ACTIVE_KEY } from './markdown/streamingContext';
    import MarkdownCodeBlock from './MarkdownCodeBlock.vue';
    import PrivacyAnnotatedText from './PrivacyAnnotatedText.vue';
    import StreamedTextContent from './StreamedTextContent.vue';

    defineOptions({ inheritAttrs: false });
    const props = defineProps<{
        node: (
            | { type: 'text'; content: string; raw: string; center?: boolean }
            | { type: 'inline_code'; code: string; raw: string }
            | CodeBlockNodeProps['node']
        ) & {
            privacyAnnotations?: PrivacyReviewAnnotation[];
        };
    }>();
    const streamActive = inject(
        MARKDOWN_STREAM_ACTIVE_KEY,
        computed(() => false)
    );
    const text = computed(() =>
        props.node.type === 'text' ? props.node.content : props.node.code
    );
    const elementClass = computed(() =>
        props.node.type === 'text'
            ? ['text-node', props.node.center ? 'text-node-center' : undefined]
            : 'inline-code'
    );
    const isStreaming = computed(
        () => streamActive.value && !props.node.privacyAnnotations?.length
    );
</script>

<template>
    <MarkdownCodeBlock v-if="node.type === 'code_block'" v-bind="$attrs" :node="node" />
    <component
        :is="node.type === 'inline_code' ? 'code' : 'span'"
        v-else-if="props.node.privacyAnnotations?.length || isStreaming"
        v-bind="$attrs"
        :class="elementClass"
    >
        <PrivacyAnnotatedText
            v-if="props.node.privacyAnnotations?.length"
            :text="text"
            :annotations="props.node.privacyAnnotations"
        />
        <StreamedTextContent v-else :text="text" :animate="true" />
    </component>
    <TextNode v-else-if="props.node.type === 'text'" v-bind="$attrs" :node="props.node" />
    <InlineCodeNode
        v-else-if="props.node.type === 'inline_code'"
        v-bind="$attrs"
        :node="props.node"
    />
</template>
