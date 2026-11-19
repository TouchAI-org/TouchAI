<script setup lang="ts">
    import { Badge } from '@components/ui/badge';
    import { RadioGroupIndicator, RadioGroupItem } from 'reka-ui';
    import { useId } from 'vue';

    withDefaults(
        defineProps<{
            label: string;
            value: string | number;
            description?: string;
            disabled?: boolean;
            testId?: string;
            trailing?: string;
            nested?: boolean;
            variant?: 'default' | 'tag';
            ariaLabel?: string;
        }>(),
        {
            description: undefined,
            disabled: false,
            testId: undefined,
            trailing: undefined,
            nested: false,
            variant: 'default',
            ariaLabel: undefined,
        }
    );
    const controlId = useId();
    const descriptionId = `${controlId}-description`;
</script>

<template>
    <RadioGroupItem
        v-if="variant === 'tag'"
        v-slot="{ checked }"
        as-child
        :value="value"
        :disabled="disabled"
        :aria-label="ariaLabel ?? label"
        :data-testid="testId"
        class="shrink-0 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50"
    >
        <Badge as="button" tone="strong" :active="checked">{{ label }}</Badge>
    </RadioGroupItem>
    <label
        v-else
        :for="controlId"
        class="flex items-center justify-between gap-3 rounded-sm py-1.5 text-compact text-text-strong"
        :class="[
            disabled ? 'cursor-default opacity-50' : 'cursor-pointer hover:bg-surface-hover',
            nested ? 'pr-4 pl-11' : 'pr-2 pl-4',
        ]"
    >
        <RadioGroupItem
            :id="controlId"
            :value="value"
            :disabled="disabled"
            :aria-label="ariaLabel ?? label"
            :aria-describedby="description ? descriptionId : undefined"
            :data-testid="testId"
            class="flex size-4 shrink-0 items-center justify-center rounded-full border border-border-strong bg-surface-floating focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-primary data-[state=checked]:bg-primary"
        >
            <RadioGroupIndicator class="flex items-center justify-center">
                <span class="size-1.5 rounded-full bg-surface-floating" />
            </RadioGroupIndicator>
        </RadioGroupItem>
        <span class="min-w-0 flex-1">
            <span>{{ label }}</span>
            <span
                v-if="description"
                :id="descriptionId"
                class="ml-2 text-caption text-muted-foreground"
            >
                {{ description }}
            </span>
        </span>
        <span
            v-if="trailing"
            class="shrink-0 text-caption whitespace-nowrap text-text-strong tabular-nums"
        >
            {{ trailing }}
        </span>
    </label>
</template>
