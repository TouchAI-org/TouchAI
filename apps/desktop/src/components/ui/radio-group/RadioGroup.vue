<script setup lang="ts">
    import { RadioGroupRoot } from 'reka-ui';
    import type { HTMLAttributes } from 'vue';

    import { cn } from '@/lib/utils';

    const props = defineProps<{
        modelValue: string | number;
        label?: string;
        disabled?: boolean;
        testId?: string;
        variant?: 'default' | 'tags';
        class?: HTMLAttributes['class'];
    }>();
    const emit = defineEmits<{ 'update:modelValue': [value: string | number] }>();
</script>

<template>
    <RadioGroupRoot
        :model-value="modelValue"
        :disabled="disabled"
        :aria-label="label"
        :data-testid="testId"
        :orientation="variant === 'tags' ? 'horizontal' : undefined"
        :class="
            cn(
                variant === 'tags' ? 'flex flex-wrap justify-start gap-1.5' : 'grid gap-0.5',
                props.class
            )
        "
        @update:model-value="emit('update:modelValue', $event as string | number)"
    >
        <slot />
    </RadioGroupRoot>
</template>
