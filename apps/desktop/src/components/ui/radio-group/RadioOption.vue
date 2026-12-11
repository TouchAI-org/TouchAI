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
            variant?: 'default' | 'tag' | 'wheel';
            ariaLabel?: string;
            compact?: boolean;
        }>(),
        {
            description: undefined,
            disabled: false,
            testId: undefined,
            trailing: undefined,
            nested: false,
            variant: 'default',
            ariaLabel: undefined,
            compact: true,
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
        <Badge as="button" :active="checked">{{ label }}</Badge>
    </RadioGroupItem>
    <RadioGroupItem
        v-else-if="variant === 'wheel'"
        :value="value"
        :disabled="disabled"
        data-focus-managed
        :aria-label="ariaLabel ?? label"
        :data-testid="testId"
        class="flex h-8 w-16 cursor-pointer items-center justify-center rounded-control bg-transparent font-serif leading-5 font-normal text-text-tertiary transition duration-(--duration-quick) ease-(--ease-smooth-out) hover:text-text-secondary focus-visible:text-text-heading focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:font-medium data-[state=checked]:text-text-heading"
        :class="
            compact
                ? 'text-xs data-[state=checked]:text-xs'
                : 'text-sm data-[state=checked]:text-sm'
        "
    >
        {{ label }}
    </RadioGroupItem>
    <label
        v-else
        :for="controlId"
        class="flex items-center justify-between gap-3 rounded-control py-1.5 text-compact text-text-heading"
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
            class="shrink-0 text-caption whitespace-nowrap text-text-heading tabular-nums"
        >
            {{ trailing }}
        </span>
    </label>
</template>
