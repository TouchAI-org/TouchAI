<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->
<template>
    <WebSearchCitation v-if="matchedSource" :source="matchedSource" />
    <WebSearchHoverCard v-else-if="isExternalHttpUrl(node.href)" :source="previewSource">
        <LinkNode
            :node="node"
            :index-key="indexKey"
            :custom-id="customId"
            :show-tooltip="false"
            draggable="false"
        />
    </WebSearchHoverCard>
    <InlineLink v-else-if="localFilePath">
        <template #icon><FileIcon :name="localFilePath" /></template>
        <LinkNode :node="localFileNode" :index-key="indexKey" :custom-id="customId" />
    </InlineLink>
    <LinkNode v-else :node="node" :index-key="indexKey" :custom-id="customId" />
</template>

<script setup lang="ts">
    import { LinkNode, type LinkNodeProps } from 'markstream-vue';
    import { computed, inject, provide, ref } from 'vue';

    import { FileIcon } from '@/components/ui/file-icon';
    import { InlineLink } from '@/components/ui/inline-link';
    import { localFilePathFromHref } from '@/utils/externalLinks';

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

    const localFilePath = computed(() => localFilePathFromHref(props.node.href));
    const localFileNode = computed(() => ({ ...props.node, title: localFilePath.value }));

    /** Search citations keep their source preview; other links keep renderer sanitization. */
    const matchedSource = computed(() => {
        if (!registry || !isExternalHttpUrl(props.node.href)) {
            return undefined;
        }
        return registry.findByUrl(props.node.href);
    });

    const previewSource = computed(() => ({
        id: `markdown-link:${props.node.href}`,
        index: 0,
        title: props.node.title?.trim() || props.node.text?.trim() || props.node.href,
        url: props.node.href,
    }));
</script>
