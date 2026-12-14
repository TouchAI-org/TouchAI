<!--
  模型标签 Vue NodeView。
  运行时完全替代 factory renderHTML 输出，提供响应式交互能力。
  data-search-tag / data-model-tag 等属性需与 renderHTML 保持一致，
  供编辑器点击处理和 CSS 选择器使用。
-->
<template>
    <NodeViewWrapper
        as="span"
        class="search-tag-chip search-tag-chip--model cursor-pointer"
        :class="{
            'search-tag-range-selected': isRangeSelected,
        }"
        data-search-tag
        data-search-tag-kind="model"
        data-model-tag
        :data-model-id="node.attrs.modelId"
        contenteditable="false"
        @click.stop="requestModelDropdown"
    >
        <Badge variant="input" :aria-description="node.attrs.modelName">
            <span class="truncate" data-no-i18n="true" translate="no">
                {{ node.attrs.modelName }}
            </span>
            <Button
                variant="tag-close"
                size="icon-xs"
                data-tag-close
                type="button"
                :aria-label="t('search.removeModel', { name: node.attrs.modelName })"
                contenteditable="false"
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
    import type { NodeViewProps } from '@tiptap/core';
    import { NodeViewWrapper } from '@tiptap/vue-3';
    import { computed } from 'vue';

    import { Badge } from '@/components/ui/badge';
    import { Button } from '@/components/ui/button';
    import { t } from '@/i18n';

    import { hasRangeSelectedDecoration } from '../utils';
    import { MODEL_TAG_ACTIVATE_EVENT } from './events';

    const props =
        defineProps<Pick<NodeViewProps, 'node' | 'deleteNode' | 'decorations' | 'editor'>>();

    const isRangeSelected = computed(() => hasRangeSelectedDecoration(props.decorations));

    function requestModelDropdown() {
        props.editor.view.dom.dispatchEvent(
            new CustomEvent(MODEL_TAG_ACTIVATE_EVENT, { bubbles: true })
        );
    }
</script>

<style scoped>
    .search-tag-chip--model.search-tag-range-selected > [data-slot='badge'],
    .search-tag-chip--model.ProseMirror-selectednode > [data-slot='badge'] {
        background-color: var(--color-selection-bg);
    }
</style>
