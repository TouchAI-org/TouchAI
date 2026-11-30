<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { Button } from '@components/ui/button';
    import { CodeBlock } from '@components/ui/code-block';
    import { CopyButton } from '@components/ui/copy-button';
    import { Tooltip } from '@components/ui/tooltip';
    import {
        type CodeBlockMonacoOptions,
        CodeBlockNode,
        type CodeBlockNodeProps,
    } from 'markstream-vue';
    import { computed, onUnmounted, ref } from 'vue';

    import { useProductAnalyticsApi } from '@/app/api/analytics/product';
    import { log } from '@/app/api/diagnostics';
    import type { PrivacyReviewAnnotation } from '@/app/api/privacy';
    import { writeClipboardText } from '@/app/api/windows/clipboard';
    import { notify } from '@/app/api/windows/notifications';
    import { t } from '@/i18n';

    import MarkdownPrivacyCode from './MarkdownPrivacyCode.vue';
    const { runResultAction } = useProductAnalyticsApi();

    defineOptions({ inheritAttrs: false });
    const props = withDefaults(
        defineProps<{
            node: CodeBlockNodeProps['node'] & { privacyAnnotations?: PrivacyReviewAnnotation[] };
            showHeader?: boolean;
            showCopyButton?: boolean;
            showCollapseButton?: boolean;
            monacoOptions?: CodeBlockMonacoOptions;
        }>(),
        {
            showHeader: true,
            showCopyButton: true,
            showCollapseButton: true,
            monacoOptions: undefined,
        }
    );
    const collapsed = ref(false);
    const expanded = ref(false);
    const lineCount = computed(() => props.node.code.split('\n').length);
    const longCode = computed(() => lineCount.value > 80);
    const rendererOptions = computed<CodeBlockMonacoOptions>(() => ({
        ...props.monacoOptions,
        // Ordinary code follows the document. Only a labelled long preview is bounded.
        MAX_HEIGHT:
            (longCode.value && !expanded.value ? 40 : lineCount.value + 4) *
            Number(props.monacoOptions?.lineHeight ?? 19),
    }));
    let disposed = false;

    async function copyCode(): Promise<boolean> {
        try {
            await runResultAction('copy_code', () => writeClipboardText(props.node.code));
            if (disposed) return false;
            notify({ title: 'TouchAI', body: t('common.copied') });
            return true;
        } catch (error) {
            log.error('[MarkdownCodeBlock] Failed to copy code:', error);
            if (!disposed) notify({ title: 'TouchAI', body: t('common.copyFailed') });
            return false;
        }
    }

    onUnmounted(() => {
        disposed = true;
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
                <Tooltip
                    v-if="props.showCollapseButton"
                    as-child
                    :text="
                        collapsed
                            ? t('conversation.message.expand')
                            : t('conversation.message.collapse')
                    "
                >
                    <Button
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
                </Tooltip>
            </div>
        </template>

        <div v-show="!collapsed">
            <CodeBlockNode
                v-bind="$attrs"
                :node="node"
                :monaco-options="rendererOptions"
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
    .markdown-code-block :deep(.stream-diffs-shell),
    .markdown-code-block :deep(.code-pre-fallback) {
        padding: 0 !important;
        background: transparent !important;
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
        gap: 0.25rem;
    }

    .code-block__collapse-icon {
        transition: transform var(--duration-quick) var(--ease-smooth-out);
    }

    .code-block__collapse-icon--expanded {
        transform: rotate(90deg);
    }
</style>
