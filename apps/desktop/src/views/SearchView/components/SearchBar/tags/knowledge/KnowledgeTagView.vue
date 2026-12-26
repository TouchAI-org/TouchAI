<!--
  知识库引用标签 NodeView。
  只展示标题和站点；原句与出处留在节点属性和发送文本里，避免挤占草稿。
-->
<template>
    <NodeViewWrapper
        as="span"
        class="search-tag-chip search-tag-chip--knowledge"
        :class="{ 'search-tag-range-selected': isRangeSelected }"
        data-search-tag
        data-search-tag-kind="knowledge"
        data-knowledge-tag
        :data-knowledge-item="node.attrs.itemId"
        :data-knowledge-site="node.attrs.siteInstance"
        :data-knowledge-start="String(node.attrs.start ?? 0)"
        :data-knowledge-end="String(node.attrs.end ?? 0)"
        :title="node.attrs.excerpt || node.attrs.title"
        contenteditable="false"
    >
        <Badge variant="input" class="max-w-72" :aria-description="node.attrs.title">
            <span class="shrink-0 text-text-tertiary" aria-hidden="true">“</span>
            <span
                class="search-tag-label min-w-0 flex-1 truncate"
                data-no-i18n="true"
                translate="no"
            >
                {{ node.attrs.title }}
            </span>
            <Button
                variant="tag-close"
                size="icon-xs"
                data-tag-close
                type="button"
                contenteditable="false"
                :aria-label="t('search.removeKnowledge', { name: node.attrs.title })"
                @mousedown.prevent.stop
                @click.stop="deleteNode"
            >
                <AppIcon name="x" class="size-3" />
            </Button>
        </Badge>
    </NodeViewWrapper>
</template>

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { Badge } from '@components/ui/badge';
    import { Button } from '@components/ui/button';
    import type { NodeViewProps } from '@tiptap/core';
    import { NodeViewWrapper } from '@tiptap/vue-3';
    import { computed } from 'vue';

    import { t } from '@/i18n';

    import { hasRangeSelectedDecoration } from '../utils';

    const props = defineProps<Pick<NodeViewProps, 'node' | 'deleteNode' | 'decorations'>>();

    const isRangeSelected = computed(() => hasRangeSelectedDecoration(props.decorations));
</script>

<style scoped>
    .search-tag-chip--knowledge.search-tag-range-selected > [data-slot='badge'],
    .search-tag-chip--knowledge.ProseMirror-selectednode > [data-slot='badge'] {
        background-color: var(--color-selection-bg);
    }
</style>
