<script setup lang="ts">
    import { type CodeBlockNodeProps, InlineCodeNode, TextNode } from 'markstream-vue';

    import type { PrivacyReviewAnnotation } from '@/app/api/privacy';

    import MarkdownCodeBlock from './MarkdownCodeBlock.vue';
    import PrivacyAnnotatedText from './PrivacyAnnotatedText.vue';

    defineOptions({ inheritAttrs: false });
    defineProps<{
        node: (
            | { type: 'text'; content: string; raw: string; center?: boolean }
            | { type: 'inline_code'; code: string; raw: string }
            | CodeBlockNodeProps['node']
        ) & {
            privacyAnnotations?: PrivacyReviewAnnotation[];
        };
    }>();
</script>

<template>
    <MarkdownCodeBlock v-if="node.type === 'code_block'" v-bind="$attrs" :node="node" />
    <component
        :is="node.type === 'inline_code' ? 'code' : 'span'"
        v-else-if="node.privacyAnnotations?.length"
        v-bind="$attrs"
        :class="node.type === 'inline_code' ? 'inline-code' : 'text-node'"
    >
        <PrivacyAnnotatedText
            :text="node.type === 'text' ? node.content : node.code"
            :annotations="node.privacyAnnotations"
        />
    </component>
    <TextNode v-else-if="node.type === 'text'" v-bind="$attrs" :node="node" />
    <InlineCodeNode v-else v-bind="$attrs" :node="node" />
</template>
