<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { Button } from '@components/ui/button';
    import { CodeBlock } from '@components/ui/code-block';
    import { CopyButton } from '@components/ui/copy-button';
    import { CodeBlockNode, type CodeBlockNodeProps, type CodeBlockOptions } from 'markstream-vue';
    import { computed, inject, onUnmounted, ref, watch } from 'vue';

    import { useProductAnalyticsApi } from '@/app/api/analytics/product';
    import { log } from '@/app/api/diagnostics';
    import type { PrivacyReviewAnnotation } from '@/app/api/privacy';
    import { writeClipboardText } from '@/app/api/windows/clipboard';
    import { notify } from '@/app/api/windows/notifications';
    import { STREAMED_TEXT_BLUR_DURATION_MS } from '@/composables/useStreamedText';
    import { t } from '@/i18n';

    import { MARKDOWN_STREAM_ACTIVE_KEY } from './markdown/streamingContext';
    import MarkdownPrivacyCode from './MarkdownPrivacyCode.vue';
    import StreamedTextContent from './StreamedTextContent.vue';
    const { runResultAction } = useProductAnalyticsApi();

    defineOptions({ inheritAttrs: false });
    const props = withDefaults(
        defineProps<{
            node: CodeBlockNodeProps['node'] & { privacyAnnotations?: PrivacyReviewAnnotation[] };
            showHeader?: boolean;
            showCopyButton?: boolean;
            showCollapseButton?: boolean;
            codeBlockOptions?: CodeBlockOptions;
        }>(),
        {
            showHeader: true,
            showCopyButton: true,
            showCollapseButton: true,
            codeBlockOptions: undefined,
        }
    );
    const collapsed = ref(false);
    const expanded = ref(false);
    const lineCount = computed(() => props.node.code.split('\n').length);
    const longCode = computed(() => lineCount.value > 80);
    const streamActive = inject(
        MARKDOWN_STREAM_ACTIVE_KEY,
        computed(() => false)
    );
    const codeStreaming = computed(() => Boolean(props.node.loading) && streamActive.value);
    const streamingCodeVisible = ref(codeStreaming.value);
    const streamingCodeStyle = computed(() => ({
        '--stream-code-font-family': props.codeBlockOptions?.fontFamily ?? 'var(--font-mono)',
        maxHeight:
            longCode.value && !expanded.value ? `${rendererOptions.value.maxHeight}px` : 'none',
    }));
    const streamingCodeLines = computed(() => props.node.code.split('\n'));
    const rendererOptions = computed<CodeBlockOptions>(() => ({
        ...props.codeBlockOptions,
        // Ordinary code follows the document. Only a labelled long preview is bounded.
        maxHeight:
            (longCode.value && !expanded.value ? 40 : lineCount.value + 4) *
            Number(props.codeBlockOptions?.lineHeight ?? 19),
    }));
    let disposed = false;
    let streamingCodeTimer: ReturnType<typeof setTimeout> | null = null;

    watch(
        codeStreaming,
        (streaming) => {
            if (streamingCodeTimer !== null) {
                clearTimeout(streamingCodeTimer);
                streamingCodeTimer = null;
            }

            if (streaming) {
                streamingCodeVisible.value = true;
                return;
            }
            if (!streamingCodeVisible.value) return;

            streamingCodeTimer = setTimeout(() => {
                streamingCodeTimer = null;
                streamingCodeVisible.value = false;
            }, STREAMED_TEXT_BLUR_DURATION_MS);
        },
        { immediate: true, flush: 'sync' }
    );

    async function copyCode(): Promise<boolean> {
        try {
            await runResultAction('copy_code', () => writeClipboardText(props.node.code));
            if (disposed) return false;
            return true;
        } catch (error) {
            log.error('[MarkdownCodeBlock] Failed to copy code:', error);
            if (!disposed) notify({ title: 'TouchAI', body: t('common.copyFailed') });
            return false;
        }
    }

    onUnmounted(() => {
        disposed = true;
        if (streamingCodeTimer !== null) clearTimeout(streamingCodeTimer);
    });
</script>

<template>
    <div v-if="node.privacyAnnotations?.length" class="relative">
        <MarkdownPrivacyCode
            :node="{ ...node, privacyAnnotations: node.privacyAnnotations }"
            :show-header="showHeader"
        />
        <CopyButton
            v-if="showHeader && showCopyButton"
            appearance="plain"
            button-class="absolute top-1.5 right-2"
            :copy="copyCode"
            :copy-label="t('common.copy')"
            :copied-label="t('common.copied')"
        />
    </div>
    <CodeBlock
        v-else
        variant="block"
        :language="props.showHeader ? props.node.language?.trim() || 'plain' : ''"
        class="markdown-code-block"
        :class="{ 'markdown-code-block--natural': !longCode || expanded }"
        :style="{ '--code-block-line-digits': node.diff ? undefined : String(lineCount).length }"
    >
        <template
            v-if="props.showHeader && (props.showCopyButton || props.showCollapseButton)"
            #actions
        >
            <div class="code-block__actions">
                <CopyButton
                    v-if="props.showCopyButton"
                    appearance="code"
                    :copy="copyCode"
                    :copy-label="t('common.copy')"
                    :copied-label="t('common.copied')"
                    icon-class="size-3.5"
                />
                <Button
                    v-if="props.showCollapseButton"
                    variant="chrome"
                    size="icon-sm"
                    :aria-label="
                        collapsed
                            ? t('conversation.message.expand')
                            : t('conversation.message.collapse')
                    "
                    :aria-pressed="collapsed"
                    @click="collapsed = !collapsed"
                >
                    <AppIcon
                        name="chevron-right"
                        class="code-block__collapse-icon size-3.5"
                        :class="{ 'code-block__collapse-icon--expanded': !collapsed }"
                    />
                </Button>
            </div>
        </template>

        <div v-show="!collapsed">
            <div v-if="streamingCodeVisible" class="code-block-content">
                <pre
                    class="markdown-code-streaming-pre"
                    :style="streamingCodeStyle"
                ><code><template v-for="(line, index) in streamingCodeLines" :key="index"><span class="markdown-code-streaming-line"><span class="markdown-code-streaming-line-number" aria-hidden="true">{{ index + 1 }}</span><StreamedTextContent class="markdown-code-streaming-line-content" :text="line" :animate="streamingCodeVisible" :keep-words-together="false" /></span><br v-if="index < streamingCodeLines.length - 1" /></template></code></pre>
            </div>
            <CodeBlockNode
                v-else
                v-bind="$attrs"
                :node="node"
                :code-block-options="rendererOptions"
                :show-header="false"
                :show-copy-button="false"
            />
            <div v-if="longCode" class="flex justify-end pt-2">
                <Button
                    variant="ghost"
                    size="sm"
                    :aria-expanded="expanded"
                    @click="expanded = !expanded"
                >
                    {{
                        expanded
                            ? t('conversation.message.collapse')
                            : t('conversation.message.expandMore')
                    }}
                </Button>
            </div>
        </div>
    </CodeBlock>
</template>

<style scoped>
    /* markstream keeps its own shell; the frame belongs to ui/CodeBlock. */
    .markdown-code-block :deep(.code-block-container) {
        margin: 0 !important;
        border: 0 !important;
        border-radius: 0 !important;
        background: transparent !important;
        box-shadow: none !important;
    }

    .markdown-code-block :deep(.code-block-shell-content) {
        background: transparent !important;
    }

    .markdown-code-block :deep(.code-block-header) {
        display: none !important;
    }

    .markdown-code-block :deep(.code-block-content),
    .markdown-code-block :deep(.code-editor-container),
    .markdown-code-block :deep(.stream-diffs-shell) {
        padding: 0 !important;
        background: transparent !important;
    }

    /* The fallback pre keeps its inline left padding, which is derived from
       these gutter values. Map that gutter to the CodeBlock header geometry. */
    .markdown-code-block :deep(.code-pre-fallback) {
        padding-top: 0 !important;
        padding-right: 0 !important;
        padding-bottom: 0 !important;
        background: transparent !important;
        --markstream-pre-line-number-top: 0px !important;
        --markstream-pre-line-number-width: var(--code-block-leading-width) !important;
        --markstream-pre-line-number-padding-left: 0px !important;
        --markstream-pre-line-number-padding-right: var(--code-block-column-gap) !important;
        --markstream-pre-line-number-separator-width: 0px !important;
        --markstream-pre-line-number-gap-to-code: 0px !important;
    }

    .markdown-code-block :deep(.code-pre-fallback:not(.markstream-pre--line-numbers)) {
        padding-left: 0 !important;
    }

    .markdown-code-block
        :deep(pre.code-pre-fallback.markstream-pre--line-numbers > .markstream-pre__line-numbers) {
        align-items: center;
    }

    .markdown-code-block
        :deep(
            pre.code-pre-fallback.markstream-pre--line-numbers
                > .markstream-pre__line-numbers
                > .markstream-pre__line-numbers-text
        ) {
        text-align: center;
    }

    /* A measured fixed height omits the native horizontal gutter and creates a
       spurious vertical scrollbar. Natural flow includes that gutter itself. */
    .markdown-code-block--natural :deep(.code-editor-container) {
        height: auto !important;
        min-height: 0 !important;
        max-height: none !important;
    }

    .code-block__actions {
        display: inline-flex;
        align-items: center;
        gap: var(--spacing);
    }

    .code-block__collapse-icon {
        transition: transform var(--duration-quick) var(--ease-smooth-out);
    }

    .code-block__collapse-icon--expanded {
        transform: rotate(90deg);
    }
</style>
