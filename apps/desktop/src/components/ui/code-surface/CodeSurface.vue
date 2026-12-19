<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiCodeSurface',
    });

    import StreamedTextContent from '@components/StreamedTextContent.vue';
    import { useStreamedText } from '@composables/useStreamedText';
    import { cva, type VariantProps } from 'class-variance-authority';
    import type { HTMLAttributes } from 'vue';
    import { computed, ref, watch } from 'vue';

    import { cn } from '@/lib/utils';

    /*
     * One monospace surface for every place the interface shows literal text:
     * tool arguments and results, bash commands and output, approval commands,
     * and the markdown code block.
     *
     * They previously each picked their own size (11/11.5/12/12.5px), line
     * height (1.58/1.6/1.65/1.7) and background (transparent, primary-50,
     * rgba(249, 250, 251), rgba(252, 251, 249)). The markdown renderer lives
     * outside Vue, so it reads the same `--color-code-*` tokens directly.
     */
    const codeSurfaceVariants = cva(
        'm-0 font-mono break-words whitespace-pre-wrap text-code-foreground select-text',
        {
            variants: {
                variant: {
                    plain: 'bg-transparent',
                    inset: 'rounded-control-sm bg-code-surface px-3 py-2',
                    strong: 'rounded-control-sm bg-code-surface-strong px-3 py-2',
                },
                size: {
                    dense: 'text-dense leading-relaxed',
                    normal: 'text-compact leading-relaxed',
                },
                scrollable: {
                    true: 'max-h-64 overflow-auto',
                    compact: 'max-h-40 overflow-auto',
                    short: 'max-h-20 overflow-auto',
                    false: '',
                },
            },
            defaultVariants: {
                variant: 'inset',
                size: 'dense',
                scrollable: false,
            },
        }
    );

    type CodeSurfaceVariants = VariantProps<typeof codeSurfaceVariants>;

    interface Props {
        /** Literal text, escaped by Vue. A slot would let the template add whitespace inside <pre>. */
        text: string;
        variant?: NonNullable<CodeSurfaceVariants['variant']>;
        size?: NonNullable<CodeSurfaceVariants['size']>;
        scrollable?: NonNullable<CodeSurfaceVariants['scrollable']>;
        streaming?: boolean;
        keepWordsTogether?: boolean;
        class?: HTMLAttributes['class'];
    }

    const props = withDefaults(defineProps<Props>(), {
        variant: 'inset',
        size: 'dense',
        scrollable: false,
        streaming: false,
        keepWordsTogether: false,
        class: '',
    });
    const emit = defineEmits<{
        'content-growth': [];
    }>();

    const streamedText = useStreamedText(
        () => props.text,
        () => props.streaming,
        { showExistingText: true }
    );
    const textForDisplay = computed(() =>
        streamedText.active.value ? streamedText.text.value : props.text
    );
    watch(textForDisplay, () => emit('content-growth'), { flush: 'post' });

    const resolvedClass = computed(() =>
        cn(
            codeSurfaceVariants({
                variant: props.variant,
                size: props.size,
                scrollable: props.scrollable,
            }),
            props.class
        )
    );

    /** The scroll owner, for call sites that follow growing output. */
    const element = ref<HTMLPreElement | null>(null);
    defineExpose({ element });
</script>

<template>
    <pre ref="element" data-slot="code-surface" :class="resolvedClass"><StreamedTextContent
        :text="textForDisplay"
        :animate="streamedText.active.value"
        :keep-words-together="props.keepWordsTogether"
    /></pre>
</template>
