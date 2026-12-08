<!-- Vendored verbatim from TouchAI pr-920 (e62eb2b9): apps/desktop/src/components/ui/code-block/CodeBlock.vue -->
<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiCodeBlock',
    });

    import { cva, type VariantProps } from 'class-variance-authority';
    import {
        getLanguageIcon,
        languageIconsRevision,
        normalizeLanguageIdentifier,
    } from 'markstream-vue';
    import type { HTMLAttributes } from 'vue';
    import { computed } from 'vue';

    import { t } from '@/i18n';
    import { cn } from '@/lib/utils';

    /*
     * One code block for the whole app.
     *
     *   block   Standalone card: markdown fences. Owns the hairline, radius and
     *           the language/copy header.
     *   flush   The body of a ui/ToolPanel: no border, no radius, the card owns
     *           the surface.
     *   inset   A compact command on a neutral grey fill within a joined panel.
     *
     * Header and body share the card fill. The header is our own row — the
     * markdown renderer's header is hidden — so the language label, the copy
     * control and their alignment are the same wherever a code block appears.
     */
    const codeBlockVariants = cva('code-block min-w-0', {
        variants: {
            variant: {
                block: 'hairline overflow-hidden rounded-card border-code-border bg-card',
                flush: 'bg-transparent',
                inset: 'code-block--inset overflow-hidden rounded-control bg-surface-neutral-soft',
            },
        },
        defaultVariants: {
            variant: 'block',
        },
    });

    type CodeBlockVariants = VariantProps<typeof codeBlockVariants>;

    interface Props {
        variant?: NonNullable<CodeBlockVariants['variant']>;
        language?: string;
        class?: HTMLAttributes['class'];
    }

    const props = withDefaults(defineProps<Props>(), {
        variant: 'block',
        language: '',
        class: '',
    });

    const LANGUAGE_LABELS: Record<string, string> = {
        ts: 'TypeScript',
        tsx: 'TSX',
        typescript: 'TypeScript',
        js: 'JavaScript',
        jsx: 'JSX',
        javascript: 'JavaScript',
        py: 'Python',
        python: 'Python',
        sh: 'Shell',
        bash: 'Shell',
        zsh: 'Shell',
        shell: 'Shell',
        json: 'JSON',
        css: 'CSS',
        scss: 'SCSS',
        html: 'HTML',
        md: 'Markdown',
        markdown: 'Markdown',
        vue: 'Vue',
        rs: 'Rust',
        rust: 'Rust',
        go: 'Go',
        sql: 'SQL',
        yml: 'YAML',
        yaml: 'YAML',
    };

    const languageLabel = computed(() => {
        const raw = props.language.trim();
        if (!raw) return '';
        if (normalizeLanguageIdentifier(raw) === 'plain') return t('markdown.codeBlock.plainText');
        return LANGUAGE_LABELS[raw.toLowerCase()] ?? raw;
    });

    const languageIcon = computed(() => {
        // Track the resolver revision so an icon that loads later repaints.
        void languageIconsRevision.value;
        return props.language ? getLanguageIcon(props.language) : '';
    });

    const resolvedClass = computed(() =>
        cn(codeBlockVariants({ variant: props.variant }), props.class)
    );
</script>

<template>
    <div :class="resolvedClass" data-slot="code-block">
        <div v-if="props.language || $slots.actions" class="code-block__header">
            <span class="code-block__title">
                <span
                    v-if="languageIcon"
                    class="code-block__language-icon"
                    aria-hidden="true"
                    v-html="languageIcon"
                ></span>
                <span class="code-block__language">{{ languageLabel }}</span>
            </span>
            <slot name="actions" />
        </div>
        <div class="code-block__body">
            <slot />
        </div>
    </div>
</template>

<style scoped>
    .code-block {
        --code-block-icon-size: calc(var(--spacing) * 3.5);
        --code-block-column-gap: calc(var(--spacing) * 2);
        --code-block-leading-width: max(
            var(--code-block-icon-size),
            calc(var(--code-block-line-digits, 1) * var(--spacing) * 2.5)
        );
    }

    .code-block__header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
        padding: 0.5rem 0.75rem;
    }

    .code-block__title {
        display: inline-flex;
        min-width: 0;
        align-items: center;
        gap: var(--code-block-column-gap);
    }

    .code-block__language-icon {
        display: inline-flex;
        width: var(--code-block-leading-width);
        height: var(--code-block-icon-size);
        flex-shrink: 0;
        align-items: center;
        justify-content: center;
    }

    .code-block__language-icon :deep(svg) {
        display: block;
        width: var(--code-block-icon-size);
        height: 100%;
    }

    .code-block__language {
        overflow: hidden;
        color: var(--color-search-control);
        font-family: var(--font-serif);
        font-size: var(--text-compact);
        font-weight: 500;
        line-height: calc(var(--spacing) * 5);
        letter-spacing: 0.01em;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .code-block__body {
        padding: 0.55rem 0.75rem 0.7rem;
    }

    .code-block__header + .code-block__body {
        padding-top: 0.2rem;
    }

    .code-block--inset .code-block__body {
        padding: calc(var(--spacing) * 4);
    }
</style>
