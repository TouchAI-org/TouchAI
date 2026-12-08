<!-- Vendored verbatim from TouchAI pr-920 (e62eb2b9): apps/desktop/src/components/ui/attachment/AttachmentCard.vue -->
<script setup lang="ts">
    import { Tooltip } from '@components/ui/tooltip';
    import { computed, ref, watch } from 'vue';

    import AppIcon from '@/components/AppIcon.vue';
    import type { AppIconName } from '@/components/appIconMap';
    import { Card } from '@/components/ui/card';
    import { t } from '@/i18n';

    defineOptions({ inheritAttrs: false });

    const props = defineProps<{
        name: string;
        tooltip?: string;
        preview?: string;
        size?: number;
        mimeType?: string;
        inline?: boolean;
        thumbnail?: 'single' | 'tile';
    }>();
    const emit = defineEmits<{ preview: [event: MouseEvent]; mousedown: [event: MouseEvent] }>();
    const failed = ref(false);
    watch(
        () => props.preview,
        () => {
            failed.value = false;
        }
    );
    const canPreview = computed(() => Boolean(props.preview) && !failed.value);
    const previewError = computed(() => (failed.value ? t('imagePreview.loadError') : undefined));
    const thumbnailOnly = computed(() => Boolean(props.thumbnail) && canPreview.value);
    const sizeLabel = computed(() => {
        const size = props.size;
        if (size === undefined || !Number.isFinite(size) || size < 0) return '';
        if (size < 1024) return `${size} B`;
        if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
        return `${(size / 1024 / 1024).toFixed(1)} MB`;
    });
    const icon = computed<AppIconName>(() => {
        if (props.mimeType === 'application/x-directory') return 'folder';
        if (props.name.toLowerCase().endsWith('.json')) return 'file-json';
        if (props.name.toLowerCase().endsWith('.pdf')) return 'document-text';
        return 'file';
    });
</script>

<template>
    <Tooltip
        as-child
        :text="tooltip ?? previewError ?? name"
        :when-truncated="
            tooltip || previewError || thumbnailOnly ? undefined : '[data-attachment-name]'
        "
    >
        <Card
            as="span"
            :as-child="!inline"
            :variant="thumbnail && canPreview ? 'ghost' : 'attachment'"
            padding="tight"
            data-attachment-card
            :data-inline="inline || undefined"
            :data-image-layout="thumbnail"
            :data-thumbnail-only="canPreview ? thumbnail : undefined"
        >
            <component
                :is="canPreview ? 'button' : 'span'"
                data-attachment-content
                :type="canPreview ? 'button' : undefined"
                :aria-haspopup="canPreview ? 'dialog' : undefined"
                :aria-label="canPreview ? t('imagePreview.open', { name }) : undefined"
                @click.stop="canPreview && emit('preview', $event)"
                @mousedown="emit('mousedown', $event)"
            >
                <span data-attachment-thumbnail>
                    <img
                        v-if="canPreview"
                        :src="preview"
                        :alt="name"
                        loading="lazy"
                        decoding="async"
                        data-no-i18n="true"
                        translate="no"
                        @error="failed = true"
                    />
                    <AppIcon v-else :name="icon" class="size-4" aria-hidden="true" />
                    <span
                        v-if="canPreview && !thumbnail"
                        data-attachment-preview-mark
                        aria-hidden="true"
                    >
                        <AppIcon name="eye" class="size-4" />
                    </span>
                </span>
                <span v-if="!thumbnail || !canPreview" class="min-w-0 flex-1 text-left">
                    <span
                        class="block truncate text-compact leading-5"
                        data-attachment-name
                        data-no-i18n="true"
                        translate="no"
                    >
                        {{ name }}
                    </span>
                    <span v-if="sizeLabel" class="block text-caption leading-4 text-text-secondary">
                        {{ sizeLabel }}
                    </span>
                </span>
            </component>
            <slot v-if="inline" name="action" />
        </Card>
    </Tooltip>
</template>

<style scoped>
    [data-attachment-card] {
        display: inline-flex;
        width: 100%;
        min-height: calc(var(--spacing) * 14);
        align-items: center;
        gap: calc(var(--spacing) * 2);
        font-family: var(--font-serif);
        vertical-align: middle;
    }
    button[data-attachment-content] {
        cursor: zoom-in;
        transition: background-color var(--duration-quick) var(--ease-smooth-out);
    }
    button[data-attachment-content]:hover {
        background: var(--color-popover);
    }
    button[data-attachment-content]:focus-visible {
        background-color: var(--color-focus-surface);
    }
    [data-attachment-thumbnail] {
        position: relative;
        display: grid;
        width: calc(var(--spacing) * 9);
        height: calc(var(--spacing) * 9);
        flex-shrink: 0;
        overflow: hidden;
        place-items: center;
        border-radius: var(--radius-control);
        background: var(--color-card-sunken);
        color: var(--color-text-secondary);
    }
    [data-attachment-thumbnail] img {
        width: 100%;
        height: 100%;
        object-fit: cover;
    }
    [data-attachment-preview-mark] {
        position: absolute;
        inset: 0;
        display: grid;
        place-items: center;
        background: var(--color-image-thumbnail-overlay);
        color: var(--color-text-inverse);
        opacity: 0;
        transition: opacity var(--duration-quick) var(--ease-smooth-out);
    }
    [data-attachment-content]:hover [data-attachment-preview-mark],
    [data-attachment-content]:focus-visible [data-attachment-preview-mark] {
        opacity: 1;
    }
    /* The inline thumbnail's equal insets keep the corners concentric and the
     * complete tag, including its hairline, below the 32px composer line. */
    [data-attachment-card][data-inline] {
        --attachment-inset: calc(var(--spacing) / 2);
        --attachment-inner-radius: max(
            0px,
            calc(var(--radius-card) - var(--attachment-inset) - var(--stroke-hairline))
        );
        width: auto;
        max-width: min(100%, calc(var(--spacing) * 64));
        min-height: 0;
        padding: var(--attachment-inset) calc(var(--spacing) * 2) var(--attachment-inset)
            var(--attachment-inset);
    }
    [data-inline] > [data-attachment-content] {
        display: inline-flex;
        min-width: 0;
        align-items: center;
        gap: inherit;
        border-radius: var(--attachment-inner-radius);
    }
    [data-attachment-card][data-inline] [data-attachment-thumbnail] {
        width: calc(var(--spacing) * 6);
        height: calc(var(--spacing) * 6);
        border-radius: var(--attachment-inner-radius);
    }
    [data-attachment-card][data-image-layout] {
        max-width: 100%;
        min-height: 0;
        overflow: hidden;
        border-radius: 0;
    }
    [data-attachment-card][data-image-layout='tile'] {
        width: 100%;
        height: 100%;
    }
    [data-attachment-card][data-thumbnail-only] {
        display: block;
        padding: 0;
        background: transparent;
        box-shadow: none;
    }
    [data-thumbnail-only] [data-attachment-thumbnail] {
        width: 100%;
        height: 100%;
        border-radius: 0;
        background: transparent;
    }
    [data-thumbnail-only='single'] [data-attachment-thumbnail] img {
        display: block;
        width: auto;
        height: auto;
        max-width: 100%;
        max-height: calc(var(--spacing) * 48);
        object-fit: contain;
    }
</style>
