<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import { SecretInput } from '@components/ui/input';

    interface Props {
        modelValue: string;
        placeholder?: string;
        disabled?: boolean;
        invalid?: boolean;
        inputClass?: string;
        inputTestId?: string;
        variant?: 'default' | 'filled';
    }

    interface Emits {
        (e: 'update:modelValue', value: string): void;
        (e: 'input'): void;
    }

    withDefaults(defineProps<Props>(), {
        placeholder: '',
        disabled: false,
        invalid: false,
        inputClass: '',
        inputTestId: undefined,
        variant: 'default',
    });

    const emit = defineEmits<Emits>();
</script>

<template>
    <SecretInput
        :model-value="modelValue"
        :placeholder="placeholder"
        :disabled="disabled"
        :invalid="invalid"
        :input-class="inputClass"
        :input-test-id="inputTestId"
        :variant="variant"
        @update:model-value="emit('update:modelValue', $event)"
        @input="emit('input')"
    />
</template>
