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

    // Popover fields are bare; the settings sidebar uses a fill to show focus.
    const SEARCH_FIELD_BASE_CLASS = 'flex min-w-0 items-center gap-2 font-serif transition-colors';
    const SEARCH_FIELD_SIZE_CLASSES = {
        default: 'rounded-control px-3 py-2',
        sm: 'h-7 rounded-control-sm px-2.5 py-1',
    } as const;

    interface Props {
        modelValue?: string;
        placeholder?: string;
        class?: HTMLAttributes['class'];
        inputClass?: HTMLAttributes['class'];
        iconClass?: HTMLAttributes['class'];
        variant?: 'bare' | 'filled';
        size?: 'default' | 'sm';
    }

    const props = withDefaults(defineProps<Props>(), {
        modelValue: '',
        placeholder: '',
        class: '',
        inputClass: '',
        iconClass: '',
        variant: 'bare',
        size: 'default',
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
    <label
        data-slot="search-field"
        :data-variant="props.variant"
        class="group"
        :class="cn(SEARCH_FIELD_BASE_CLASS, SEARCH_FIELD_SIZE_CLASSES[props.size], props.class)"
    >
        <AppIcon
            name="search"
            data-slot="search-field-icon"
            :class="
                cn(
                    'size-3.5 shrink-0 text-text-tertiary group-focus-within:text-text-primary',
                    props.iconClass
                )
            "
        />
        <input
            ref="inputElement"
            data-focus-managed
            type="text"
            v-bind="delegatedAttrs"
            :value="props.modelValue"
            :placeholder="props.placeholder"
            :class="
                cn(
                    'min-w-0 flex-1 appearance-none border-0 bg-transparent text-xs text-text-primary outline-none placeholder:text-text-tertiary [&::-webkit-search-cancel-button]:appearance-none',
                    props.inputClass
                )
            "
            @input="handleInput"
        />
    </label>
</template>

<style scoped>
    [data-slot='search-field'][data-variant='filled'] {
        background-color: var(--search-field-background, var(--color-surface-sunken));
    }

    [data-slot='search-field'][data-variant='filled']:focus-within {
        background-color: var(--color-focus-surface);
    }
</style>
