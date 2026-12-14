<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { Button } from '@components/ui/button';
    import {
        NumberFieldDecrement,
        NumberFieldIncrement,
        NumberFieldInput,
        NumberFieldRoot,
    } from 'reka-ui';

    import { t } from '@/i18n';

    const props = defineProps<{
        id: string;
        modelValue: number;
        min: number;
        max: number;
        unit?: string;
    }>();
    const emit = defineEmits<{ 'update:modelValue': [value: number] }>();

    function restoreEmpty(event: Event) {
        const input = event.target as HTMLInputElement;
        if (!input.value.trim()) input.value = String(props.modelValue);
    }
</script>

<template>
    <NumberFieldRoot
        :id="id"
        :model-value="modelValue"
        :min="min"
        :max="max"
        :step="1"
        :format-options="{ maximumFractionDigits: 0, useGrouping: false }"
        disable-wheel-change
        class="t-control relative flex h-9 w-full items-center rounded-control bg-surface-sunken px-1 focus-within:bg-focus-surface"
        @update:model-value="(value) => value !== undefined && emit('update:modelValue', value)"
    >
        <NumberFieldDecrement as-child :aria-label="t('common.decrease')">
            <Button type="button" variant="ghost" size="icon-sm" class="shrink-0">
                <AppIcon name="minus" class="size-4" aria-hidden="true" />
            </Button>
        </NumberFieldDecrement>
        <NumberFieldInput
            data-focus-managed
            :aria-valuetext="unit ? `${modelValue} ${unit}` : undefined"
            class="h-full min-w-0 flex-1 bg-transparent text-center font-serif text-sm text-text-primary tabular-nums outline-none"
            :class="{ 'pr-5': unit }"
            @blur="restoreEmpty"
            @keydown.enter="restoreEmpty"
        />
        <span
            v-if="unit"
            aria-hidden="true"
            class="pointer-events-none absolute left-1/2 ml-1 text-compact text-text-secondary"
        >
            {{ unit }}
        </span>
        <NumberFieldIncrement as-child :aria-label="t('common.increase')">
            <Button type="button" variant="ghost" size="icon-sm" class="shrink-0">
                <AppIcon name="plus" class="size-4" aria-hidden="true" />
            </Button>
        </NumberFieldIncrement>
    </NumberFieldRoot>
</template>
