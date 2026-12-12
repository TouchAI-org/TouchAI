<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiInput',
        inheritAttrs: false,
    });

    import { cva, type VariantProps } from 'class-variance-authority';
    import type { HTMLAttributes, InputHTMLAttributes } from 'vue';
    import { computed, ref, useAttrs, useSlots } from 'vue';

    import { cn } from '@/lib/utils';

    // The primitive owns focus; the global native fallback must not add a second treatment.
    // t-control owns motion timing, and caller geometry merges through cn().
    const inputVariants = cva(
        't-control hairline flex h-9 w-full appearance-none rounded-control bg-surface-raised px-3 py-2 font-serif text-sm text-text-primary shadow-none outline-none placeholder:text-text-tertiary focus-visible:bg-focus-surface disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:text-text-tertiary',
        {
            variants: {
                variant: {
                    default: '',
                    filled: 'rounded-control border-transparent bg-surface-sunken px-3 py-2 text-compact text-text-primary',
                    /*
                     * Borderless field for an inline "other" answer: the surrounding grid cell owns
                     * the geometry and the surface, so the primitive only keeps focus behaviour.
                     */
                    inline: 'h-auto border-0 bg-transparent px-0 py-0 text-inherit inset-shadow-none focus-visible:bg-transparent focus-visible:inset-shadow-none',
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
        /** Channel 2A muted terracotta inset hairline (zero vertical shift). */
        invalid?: boolean;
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
        disabled: false,
        invalid: false,
        id: undefined,
        name: undefined,
        autocomplete: undefined,
        variant: 'default',
    });

    const emit = defineEmits<Emits>();
    const attrs = useAttrs();
    const slots = useSlots();
    const inputRef = ref<HTMLInputElement | null>(null);

    defineExpose({
        focus: () => inputRef.value?.focus(),
        blur: () => inputRef.value?.blur(),
        select: () => inputRef.value?.select(),
        el: inputRef,
    });

    const hasAdornments = computed(() => Boolean(slots.prefix || slots.suffix));
    const value = computed(() => (props.modelValue == null ? '' : String(props.modelValue)));

    const resolvedClass = computed(() =>
        cn(
            inputVariants({ variant: props.variant }),
            !props.invalid && 'focus-visible:inset-shadow-none',
            props.variant === 'filled' && !props.invalid && 'inset-shadow-none',
            props.invalid &&
                't-field-invalid inset-shadow-field-invalid focus-visible:inset-shadow-field-invalid-focus',
            Boolean(slots.prefix) && 'pl-9',
            Boolean(slots.suffix) && 'pr-9',
            props.class
        )
    );

    const handleInput = (event: Event) => {
        const target = event.target as HTMLInputElement;
        emit('update:modelValue', target.value);
        emit('input', event);
    };
</script>

<template>
    <div v-if="hasAdornments" class="relative flex w-full items-center">
        <span
            v-if="$slots.prefix"
            class="pointer-events-none absolute left-3 inline-flex items-center text-text-tertiary"
        >
            <slot name="prefix" />
        </span>
        <input
            v-bind="attrs"
            :id="id"
            ref="inputRef"
            data-focus-managed
            :aria-invalid="invalid || undefined"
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
        <span
            v-if="$slots.suffix"
            class="absolute right-1.5 inline-flex items-center text-text-tertiary"
        >
            <slot name="suffix" />
        </span>
    </div>
    <input
        v-else
        v-bind="attrs"
        :id="id"
        ref="inputRef"
        data-focus-managed
        :aria-invalid="invalid || undefined"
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
