<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import type { AppIconName } from '@components/appIconMap';
    import { Checkbox } from '@components/ui/checkbox';
    import { AccordionContent, AccordionHeader, AccordionItem, AccordionTrigger } from 'reka-ui';
    import { useId } from 'vue';

    defineProps<{
        value: string;
        label: string;
        checked: boolean | 'indeterminate';
        disabled?: boolean;
        testId?: string;
        appearance?: 'section' | 'row';
        description?: string;
        trailing?: string;
        icon?: AppIconName;
        nested?: boolean;
    }>();
    const emit = defineEmits<{
        'update:checked': [checked: boolean | 'indeterminate'];
    }>();
    const descriptionId = useId();
</script>

<template>
    <AccordionItem
        v-slot="{ open }"
        :value="value"
        :disabled="disabled"
        :aria-label="label"
        role="group"
        class="text-compact text-text-heading"
        :class="appearance === 'row' ? '' : 'space-y-2'"
    >
        <div
            class="flex items-center gap-3"
            :class="appearance === 'row' ? (nested ? 'py-2 pr-4 pl-11' : 'px-4 py-2') : ''"
        >
            <Checkbox
                :model-value="checked"
                :aria-label="label"
                :aria-describedby="description ? descriptionId : undefined"
                :disabled="disabled"
                :data-testid="testId"
                @update:model-value="emit('update:checked', $event)"
            />
            <AppIcon
                v-if="icon"
                :name="icon"
                class="size-4 shrink-0 text-text-secondary"
                aria-hidden="true"
            />
            <AccordionHeader class="min-w-0 flex-1">
                <AccordionTrigger
                    :aria-label="label"
                    :data-testid="testId ? `${testId}-expand` : undefined"
                    class="flex w-full cursor-pointer items-center gap-3 rounded-control text-left text-text-heading outline-none focus-visible:outline-2 focus-visible:outline-focus disabled:cursor-default disabled:opacity-50"
                    :class="
                        appearance === 'row'
                            ? 'justify-start'
                            : 'settings-section-title justify-between py-1'
                    "
                >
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
                    <AppIcon
                        name="chevron-right"
                        class="t-rotate-indicator size-3.5 shrink-0 text-muted-foreground"
                        :class="{ 'rotate-90': open }"
                        aria-hidden="true"
                    />
                </AccordionTrigger>
            </AccordionHeader>
        </div>
        <AccordionContent class="t-accordion" :inert="!open">
            <div :class="appearance === 'row' ? 'pb-3' : 'settings-row-group'"><slot /></div>
        </AccordionContent>
    </AccordionItem>
</template>
