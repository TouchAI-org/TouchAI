<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import type { HTMLAttributes } from 'vue';

    import { cn } from '@/lib/utils';

    /*
     * Disclosure row (DESIGN.md § 4.1).
     *
     * The expandable header of a run, tool log, source card or model group. Every one of
     * them used to hand-write the same native button plus its `aria-expanded` wiring, and
     * each drifted in how it announced state to assistive technology.
     *
     * Layout stays with the caller: a disclosure header is a full-width row in one place
     * and a flex-1 trigger inside a toolbar in another, so this primitive owns the
     * contract (native button, expanded state, focus management) and never the geometry.
     */
    defineOptions({
        name: 'UiDisclosureRow',
        inheritAttrs: false,
    });

    const props = withDefaults(
        defineProps<{
            /** Whether the controlled region is open. */
            expanded: boolean;
            /** Id of the region this header controls. */
            controls?: string;
            disabled?: boolean;
            class?: HTMLAttributes['class'];
        }>(),
        {
            controls: undefined,
            disabled: false,
            class: '',
        }
    );
</script>

<template>
    <button
        v-bind="$attrs"
        type="button"
        data-focus-managed
        :aria-expanded="props.expanded"
        :aria-controls="props.controls"
        :disabled="props.disabled"
        :class="cn(props.class)"
    >
        <slot />
    </button>
</template>
