<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiMiddleTruncate',
    });

    import { Tooltip } from '@components/ui/tooltip';
    import type { HTMLAttributes } from 'vue';
    import { computed } from 'vue';

    import { cn } from '@/lib/utils';

    /*
     * Middle-ellipsis path/URL display (DESIGN.md § 3.1, § 5.5):
     * Preserves both prefix directory and trailing filename/extension in `--font-sans`,
     * showing full string in a Warm Paper tooltip when truncated.
     */
    const props = withDefaults(
        defineProps<{
            text: string;
            tailChars?: number;
            class?: HTMLAttributes['class'];
        }>(),
        {
            tailChars: 14,
            class: '',
        }
    );

    const parts = computed(() => {
        const value = props.text ?? '';
        const keep = Math.max(4, props.tailChars);
        if (value.length <= keep + 4) {
            return { head: value, tail: '' };
        }
        return {
            head: value.slice(0, value.length - keep),
            tail: value.slice(value.length - keep),
        };
    });
</script>

<template>
    <Tooltip as-child :text="text" when-truncated="[data-middle-truncate-head]">
        <span
            data-slot="middle-truncate"
            :class="cn('inline-flex max-w-full min-w-0 items-baseline font-sans', props.class)"
        >
            <span data-middle-truncate-head class="min-w-0 truncate">{{ parts.head }}</span>
            <span v-if="parts.tail" class="shrink-0 whitespace-pre">{{ parts.tail }}</span>
        </span>
    </Tooltip>
</template>
