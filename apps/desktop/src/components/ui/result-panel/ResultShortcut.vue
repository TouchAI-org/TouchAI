<template>
    <Primitive
        :as="as"
        :type="as === 'button' ? 'button' : undefined"
        data-slot="result-shortcut"
        class="inline-flex shrink-0 items-center gap-1.5 rounded-xs text-xs leading-5 whitespace-nowrap text-search-control select-none"
        :class="
            as === 'button'
                ? 'min-h-7 cursor-pointer outline-none hover:text-search-text focus-visible:text-search-text'
                : undefined
        "
    >
        <span v-if="keys.length" class="inline-flex items-center gap-1">
            <template v-for="(key, index) in keys" :key="key">
                <span v-if="index && separator" class="text-search-muted">{{ separator }}</span>
                <Keycap tone="default" size="sm">{{ key }}</Keycap>
            </template>
        </span>
        {{ label }}
    </Primitive>
</template>

<script setup lang="ts">
    import { Keycap } from '@components/ui/keycap';
    import { Primitive } from 'reka-ui';

    import type { ResultPanelShortcut } from './types';

    defineOptions({ name: 'UiResultShortcut' });

    withDefaults(defineProps<ResultPanelShortcut & { as?: 'span' | 'button' }>(), {
        as: 'span',
        separator: undefined,
    });
</script>
