<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->
<template>
    <WebSearchCitation v-if="matchedSource" :source="matchedSource" />
    <WebSearchHoverCard
        v-else-if="isExternalHttpUrl(node.href)"
        :source="previewSource"
        :label="visibleLabel"
    >
        <LinkNode
            :node="node"
            :index-key="indexKey"
            :custom-id="customId"
            :show-tooltip="false"
            :title="undefined"
            draggable="false"
        />
    </WebSearchHoverCard>
    <LinkNode v-else :node="node" :index-key="indexKey" :custom-id="customId" />
</template>

<script setup lang="ts">
    import { type BaseNode, LinkNode, type LinkNodeProps } from 'markstream-vue';
    import { computed, inject, provide, ref } from 'vue';

    import { isExternalHttpUrl, WEB_SEARCH_CITATIONS_KEY } from './citations';
    import WebSearchCitation from './WebSearchCitation.vue';
    import WebSearchHoverCard from './WebSearchHoverCard.vue';

    /** 与 `markstream-vue` 的 `link` 自定义节点契约一致。 */
    interface Props {
        node: LinkNodeProps['node'];
        indexKey: number | string;
        customId?: string;
    }

    const props = defineProps<Props>();

    const registry = inject(WEB_SEARCH_CITATIONS_KEY, null);
    provide('markstreamShowTooltips', ref(false));

    /** Search citations keep their source preview; other links keep renderer sanitization. */
    const matchedSource = computed(() => {
        if (!registry || !isExternalHttpUrl(props.node.href)) {
            return undefined;
        }
        return registry.findByUrl(props.node.href);
    });

    interface LabelPart extends BaseNode {
        children?: LabelPart[];
        content?: string;
        alt?: string;
    }

    // LinkNode.text includes Markdown delimiters even when its children render in bold or italics.
    function labelText(part: LabelPart): string {
        if (part.children?.length) return part.children.map(labelText).join('');
        return part.content ?? part.code ?? part.alt ?? part.raw;
    }

    const visibleLabel = computed(
        () => props.node.children.map(labelText).join('') || props.node.text
    );

    const previewSource = computed(() => ({
        id: `markdown-link:${props.node.href}`,
        index: 0,
        title: props.node.title ?? '',
        url: props.node.href,
    }));
</script>
