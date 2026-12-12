<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiEntityToggleRow',
    });

    import { Switch } from '@components/ui/switch';
    import type { HTMLAttributes } from 'vue';

    import { cn } from '@/lib/utils';

    /*
     * Accessible sibling-control entity row (DESIGN.md § 5.5):
     * Main interactive area and trailing Switch/actions are DOM siblings
     * rather than nested interactive buttons.
     */
    const props = withDefaults(
        defineProps<{
            title: string;
            description?: string;
            enabled?: boolean;
            showSwitch?: boolean;
            disabled?: boolean;
            selected?: boolean;
            interactive?: boolean;
            switchAriaLabel?: string;
            class?: HTMLAttributes['class'];
        }>(),
        {
            description: undefined,
            enabled: false,
            showSwitch: true,
            disabled: false,
            selected: false,
            interactive: false,
            switchAriaLabel: undefined,
            class: '',
        }
    );

    const emit = defineEmits<{
        select: [];
        'update:enabled': [value: boolean];
    }>();
</script>

<template>
    <div
        data-slot="entity-toggle-row"
        :data-selected="selected || undefined"
        :class="
            cn(
                'flex min-w-0 items-center justify-between gap-3 rounded-card px-4 py-3 transition-colors',
                selected ? 'bg-surface-selected' : 'hover:bg-surface-hover-soft',
                props.class
            )
        "
    >
        <component
            :is="interactive ? 'button' : 'div'"
            :type="interactive ? 'button' : undefined"
            class="flex min-w-0 flex-1 items-center gap-3 text-left outline-none focus-visible:rounded-control focus-visible:bg-focus-surface"
            @click="interactive && emit('select')"
        >
            <div v-if="$slots.leading" class="shrink-0">
                <slot name="leading" />
            </div>
            <div class="min-w-0 flex-1">
                <div class="flex min-w-0 items-center gap-2">
                    <span class="truncate text-compact font-medium text-text-heading">
                        {{ title }}
                    </span>
                    <slot name="meta" />
                </div>
                <p v-if="description" class="mt-0.5 truncate text-caption text-text-tertiary">
                    {{ description }}
                </p>
            </div>
        </component>

        <div class="flex shrink-0 items-center gap-2">
            <slot name="actions" />
            <Switch
                v-if="showSwitch"
                :model-value="enabled"
                :disabled="disabled"
                :aria-label="switchAriaLabel ?? title"
                @update:model-value="emit('update:enabled', $event)"
            />
        </div>
    </div>
</template>
