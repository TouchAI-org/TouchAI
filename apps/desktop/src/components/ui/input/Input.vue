<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiInput',
        // 不把 $attrs 自动继承到根节点，而是显式转发到原生 <input>。
        // 否则 maxlength / aria-* / data-* / spellcheck 等属性会被丢在组件外层，
        // 无法到达真正接收用户输入的元素。
        inheritAttrs: false,
    });

    import { cva, type VariantProps } from 'class-variance-authority';
    import type { HTMLAttributes, InputHTMLAttributes } from 'vue';
    import { computed, ref, useAttrs } from 'vue';

    import { cn } from '@/lib/utils';

    // The primitive owns focus; the global native fallback must not add a second treatment.
    // t-control owns motion timing, and caller geometry merges through cn().
    const inputVariants = cva(
        't-control flex h-9 w-full appearance-none rounded-control border border-border bg-surface-raised px-3 py-2 text-sm text-text-primary shadow-none outline-none [box-shadow:none] placeholder:text-text-tertiary focus-visible:bg-focus-surface focus:shadow-none focus:[box-shadow:none] disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:text-text-tertiary',
        {
            variants: {
                variant: {
                    default: '',
                    filled: 'rounded-control border-transparent bg-surface-sunken px-3 py-2 text-compact text-text-primary',
                    search: 'rounded-none border-0 bg-transparent text-foreground placeholder:text-muted-foreground focus:border-transparent',
                },
            },
            defaultVariants: {
                variant: 'default',
            },
        }
    );

    type InputVariants = VariantProps<typeof inputVariants>;
    type InputVariant = NonNullable<InputVariants['variant']>;

    interface Props {
        class?: HTMLAttributes['class'];
        modelValue?: string | number | null;
        type?: InputHTMLAttributes['type'];
        placeholder?: string;
        disabled?: boolean;
        id?: string;
        name?: string;
        autocomplete?: string;
        variant?: InputVariant;
    }

    interface Emits {
        (e: 'update:modelValue', value: string): void;
        (e: 'input', event: Event): void;
        (e: 'focus', event: FocusEvent): void;
        (e: 'blur', event: FocusEvent): void;
    }

    const props = withDefaults(defineProps<Props>(), {
        modelValue: '',
        type: 'text',
        class: '',
        placeholder: '',
        id: undefined,
        name: undefined,
        autocomplete: undefined,
        variant: 'default',
    });

    const emit = defineEmits<Emits>();

    const attrs = useAttrs();

    const inputRef = ref<HTMLInputElement | null>(null);

    /*
     * 向父组件暴露原生 input 的方法。
     * 调用点常用 ref="inputRef" 后直接 inputRef.value?.focus()，
     * 若组件不暴露这些方法，那类调用会在运行时报
     * "inputRef.value?.focus is not a function"。
     */
    defineExpose({
        focus: () => inputRef.value?.focus(),
        blur: () => inputRef.value?.blur(),
        select: () => inputRef.value?.select(),
        /** 原生元素本身，供需要读 selectionStart 等属性的调用点使用 */
        el: inputRef,
    });

    const value = computed(() => (props.modelValue == null ? '' : String(props.modelValue)));

    const resolvedClass = computed(() =>
        cn(inputVariants({ variant: props.variant }), props.class)
    );

    const handleInput = (event: Event) => {
        const target = event.target as HTMLInputElement;
        emit('update:modelValue', target.value);
        emit('input', event);
    };
</script>

<template>
    <input
        v-bind="attrs"
        :id="id"
        ref="inputRef"
        data-focus-managed
        :value="value"
        :type="type"
        :placeholder="placeholder"
        :disabled="disabled"
        :name="name"
        :autocomplete="autocomplete"
        :class="resolvedClass"
        @input="handleInput"
        @focus="$emit('focus', $event)"
        @blur="$emit('blur', $event)"
    />
</template>
