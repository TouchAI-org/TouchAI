<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiSearchField',
        // The attributes belong on the real <input>, not on the wrapping field.
        inheritAttrs: false,
    });

    import AppIcon from '@components/AppIcon.vue';
    import type { HTMLAttributes } from 'vue';
    import { computed, ref, useAttrs } from 'vue';

    import { cn } from '@/lib/utils';

    /*
     * The search field at the top of a popover.
     *
     * The session history and the model picker carried byte-identical copies of
     * this markup. It is deliberately not a box: no fill, no rule, no border.
     * The icon, placeholder and caret identify the field; its background stays
     * transparent during hover and focus in both panels.
     */
    const SEARCH_FIELD_CLASS =
        'flex min-w-0 items-center gap-2 rounded-control px-3 py-2 font-serif transition-colors';

    interface Props {
        modelValue?: string;
        placeholder?: string;
        class?: HTMLAttributes['class'];
        inputClass?: HTMLAttributes['class'];
    }

    const props = withDefaults(defineProps<Props>(), {
        modelValue: '',
        placeholder: '',
        class: '',
        inputClass: '',
    });

    const emit = defineEmits<{
        (event: 'update:modelValue', value: string): void;
        (event: 'input', value: Event): void;
    }>();

    const attrs = useAttrs();
    const inputElement = ref<HTMLInputElement | null>(null);

    const delegatedAttrs = computed(() => {
        const delegated = { ...attrs } as Record<string, unknown>;
        delete delegated.class;
        return delegated;
    });

    function handleInput(event: Event) {
        const target = event.target as HTMLInputElement;
        emit('update:modelValue', target.value);
        emit('input', event);
    }

    function focus(options?: { preventScroll?: boolean }) {
        inputElement.value?.focus(options);
    }

    function select() {
        inputElement.value?.select();
    }

    defineExpose({ focus, select });
</script>

<template>
    <label data-slot="search-field" :class="cn(SEARCH_FIELD_CLASS, props.class)">
        <AppIcon name="search" class="size-3.5 shrink-0 text-text-tertiary" />
        <input
            ref="inputElement"
            v-bind="delegatedAttrs"
            :value="props.modelValue"
            type="text"
            :placeholder="props.placeholder"
            :class="
                cn(
                    'min-w-0 flex-1 border-0 bg-transparent text-xs text-text-primary outline-none placeholder:text-text-tertiary',
                    props.inputClass
                )
            "
            @input="handleInput"
        />
    </label>
</template>
