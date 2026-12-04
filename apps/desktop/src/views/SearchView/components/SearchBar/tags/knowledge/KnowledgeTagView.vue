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
        <span class="search-tag-content">
            <span class="search-tag-icon search-tag-icon--knowledge" aria-hidden="true">“</span>
            <span class="search-tag-label search-tag-label--knowledge">
                {{ node.attrs.title }}
            </span>
            <button
                class="search-tag-close search-tag-close--knowledge"
                data-tag-close
                type="button"
                contenteditable="false"
                :aria-label="`移除引用 ${node.attrs.title}`"
                @mousedown.prevent.stop="deleteNode"
            >
                ×
            </button>
        </span>
    </NodeViewWrapper>
</template>

<script setup lang="ts">
    import type { NodeViewProps } from '@tiptap/core';
    import { NodeViewWrapper } from '@tiptap/vue-3';
    import { computed } from 'vue';

    import { hasRangeSelectedDecoration } from '../utils';

    const props = defineProps<Pick<NodeViewProps, 'node' | 'deleteNode' | 'decorations'>>();

    const isRangeSelected = computed(() => hasRangeSelectedDecoration(props.decorations));
</script>

<style scoped>
    .search-tag-chip--knowledge {
        max-width: 18rem;
        border: 0 solid transparent;
        border-inline-width: 0.25rem;
        border-radius: 0.375rem;
        background-clip: padding-box;
        background-color: var(--color-gray-100);
        padding: 0 0.5rem;
        font-size: 0.75rem;
        color: var(--color-gray-700);
        vertical-align: baseline;
    }

    .search-tag-label--knowledge {
        overflow: hidden;
        max-width: 12rem;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .search-tag-icon--knowledge {
        margin-inline-end: 0.25rem;
        font-family: var(--font-serif);
        font-size: 0.875rem;
        color: var(--color-gray-500);
    }

    .search-tag-close--knowledge {
        color: var(--color-gray-600);
    }

    .search-tag-close--knowledge:hover {
        background-color: var(--color-gray-200);
    }

    .search-tag-chip--knowledge.search-tag-range-selected {
        box-shadow: inset 0 0 0 1px var(--color-gray-300);
    }

    .search-tag-chip--knowledge.ProseMirror-selectednode {
        background-color: var(--color-gray-100);
        box-shadow: inset 0 0 0 1px var(--color-gray-400);
    }
</style>
