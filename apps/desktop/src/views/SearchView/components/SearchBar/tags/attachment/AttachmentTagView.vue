<!--
  附件标签 Vue NodeView。
  根据 fileType 动态展示：图片显示缩略图预览，文件显示行内引用。
  支持 supportStatus 驱动置灰（opacity + grayscale）和悬停提示。
-->
<template>
    <NodeViewWrapper
        as="span"
        class="search-tag-chip search-tag-chip--attachment"
        :class="{
            'search-tag-chip--image': isImage,
            'search-tag-range-selected': isRangeSelected,
            'search-tag-chip--unsupported': isUnsupported,
        }"
        data-search-tag
        data-local-keyboard
        data-search-tag-kind="attachment"
        data-attachment-tag
        data-no-i18n="true"
        translate="no"
        :data-attachment-id="node.attrs.attachmentId"
        :data-attachment-file="!isImage ? '' : undefined"
        contenteditable="false"
        :aria-description="tooltipText"
    >
        <AttachmentCard
            inline
            :name="fileName"
            :tooltip="tooltipText"
            :preview="isImage ? node.attrs.preview : undefined"
            @mousedown.prevent.stop
            @preview="showPreview"
        />
        <button
            v-if="isImage"
            class="search-tag-close search-tag-close--attachment"
            data-tag-close
            type="button"
            :aria-label="t('attachment.remove', { name: fileName })"
            contenteditable="false"
            @mousedown.prevent.stop
            @click.stop="deleteNode"
        >
            <AppIcon name="x" class="size-3" />
        </button>
    </NodeViewWrapper>
</template>

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import type { NodeViewProps } from '@tiptap/core';
    import { NodeViewWrapper } from '@tiptap/vue-3';
    import { computed } from 'vue';

    import AttachmentCard from '@/components/ui/attachment/AttachmentCard.vue';
    import { useImagePreview } from '@/components/ui/image-preview/useImagePreview';
    import { t } from '@/i18n';

    import { hasRangeSelectedDecoration } from '../utils';

    const props = defineProps<Pick<NodeViewProps, 'node' | 'deleteNode' | 'decorations'>>();

    const preview = useImagePreview();
    function showPreview(event: MouseEvent) {
        const trigger = event.currentTarget as HTMLElement;
        void preview.open(
            [
                {
                    src: props.node.attrs.preview,
                    name: fileName.value,
                    element: trigger.querySelector('img') ?? undefined,
                },
            ],
            0,
            trigger
        );
    }
    const fileName = computed(() => props.node.attrs.fileName || 'file');
    const isImage = computed(() => props.node.attrs.fileType === 'image');

    /**
     * 范围选区高亮：ProseMirror 的原生 ::selection 无法覆盖原子节点，
     * 因此通过 tagRangeSelectionPlugin 注入 Decoration，
     * 此处检测装饰类名来驱动视觉高亮。
     */
    const isRangeSelected = computed(() => hasRangeSelectedDecoration(props.decorations));

    /** 当前模型不支持该附件类型时为 true，驱动标签置灰样式。 */
    const isUnsupported = computed(
        () =>
            props.node.attrs.supportStatus === 'unsupported-image' ||
            props.node.attrs.supportStatus === 'unsupported-file'
    );

    /** 悬停提示说明当前模型不支持的附件类型。 */
    const tooltipText = computed(() => {
        if (props.node.attrs.supportStatus === 'unsupported-image') {
            return `${fileName.value}${t('conversation.attachment.unsupportedImageSuffix')}`;
        }
        if (props.node.attrs.supportStatus === 'unsupported-file') {
            return `${fileName.value}${t('conversation.attachment.unsupportedFileSuffix')}`;
        }
        return undefined;
    });
</script>

<style scoped>
    .search-tag-chip--attachment {
        position: relative;
        display: inline-flex;
        max-width: 100%;
        align-items: center;
        margin: 0 var(--spacing);
        padding: 0;
        background: transparent;
        vertical-align: middle;
        line-height: 1;
    }
    .search-tag-chip--unsupported {
        opacity: 0.5;
        filter: grayscale(1);
    }
    .search-tag-close--attachment {
        position: absolute;
        top: calc(var(--spacing) * -1);
        right: calc(var(--spacing) * -1);
        display: grid;
        width: calc(var(--spacing) * 4);
        height: calc(var(--spacing) * 4);
        place-items: center;
        border-radius: var(--radius-control);
        background: var(--color-popover);
        color: var(--color-text-secondary);
        box-shadow: var(--shadow-floating-control);
    }
    .search-tag-close--attachment:focus-visible {
        background: var(--color-focus-surface);
        color: var(--color-text-primary);
    }
    .search-tag-chip--attachment.search-tag-range-selected,
    .search-tag-chip--attachment.ProseMirror-selectednode {
        border-radius: var(--radius-card);
        background: var(--color-selection-bg);
    }
    .search-tag-chip--attachment:is(.search-tag-range-selected, .ProseMirror-selectednode)
        :deep([data-attachment-card]) {
        background-color: var(--color-selection-bg);
    }
    .search-tag-chip--attachment:is(.search-tag-range-selected, .ProseMirror-selectednode)
        :deep(img) {
        filter: brightness(var(--brightness-focus-image));
    }
</style>
