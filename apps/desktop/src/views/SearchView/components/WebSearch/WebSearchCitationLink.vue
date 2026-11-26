<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->
<template>
    <WebSearchCitation v-if="matchedSource" :source="matchedSource" />
    <InlineLink v-else-if="isExternalHttpUrl(node.href)">
        <template #icon>
            <SourceFavicon :source="{ url: node.href }" :size="12" />
        </template>
        <LinkNode :node="node" :index-key="indexKey" :custom-id="customId" />
    </InlineLink>
    <LinkNode v-else :node="node" :index-key="indexKey" :custom-id="customId" />
</template>

<script setup lang="ts">
    import { InlineLink } from '@components/ui/inline-link';
    import { LinkNode, type LinkNodeProps } from 'markstream-vue';
    import { computed, inject } from 'vue';

    import { isExternalHttpUrl, WEB_SEARCH_CITATIONS_KEY } from './citations';
    import SourceFavicon from './SourceFavicon.vue';
    import WebSearchCitation from './WebSearchCitation.vue';

    /** 与 `markstream-vue` 的 `link` 自定义节点契约一致。 */
    interface Props {
        node: LinkNodeProps['node'];
        indexKey: number | string;
        customId?: string;
    }

    const props = defineProps<Props>();

    const registry = inject(WEB_SEARCH_CITATIONS_KEY, null);

    /** Search citations keep their source preview; other links keep renderer sanitization. */
    const matchedSource = computed(() => {
        if (!registry || !isExternalHttpUrl(props.node.href)) {
            return undefined;
        }
        return registry.findByUrl(props.node.href);
    });
</script>
