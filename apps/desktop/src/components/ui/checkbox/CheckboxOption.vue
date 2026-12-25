<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import type { AppIconName } from '@components/appIconMap';
    import { computed, useId } from 'vue';

    import Checkbox from './Checkbox.vue';

    const props = withDefaults(
        defineProps<{
            label: string;
            description?: string;
            checked: boolean | 'indeterminate';
            disabled?: boolean;
            testId?: string;
            trailing?: string;
            badge?: string;
            icon?: AppIconName;
            nested?: boolean;
            depth?: 0 | 1 | 2;
            density?: 'default' | 'compact' | 'flush';
            reserveActionSpace?: boolean;
            actionSize?: 'small' | 'default';
        }>(),
        {
            density: 'default',
            depth: 0,
            description: undefined,
            testId: undefined,
            trailing: undefined,
            badge: undefined,
            icon: undefined,
            nested: false,
            reserveActionSpace: false,
            actionSize: 'small',
        }
    );
    const emit = defineEmits<{
        'update:checked': [checked: boolean | 'indeterminate'];
    }>();
    const controlId = useId();
    const descriptionId = `${controlId}-description`;
    const layoutClass = computed(() => {
        if (props.depth === 2) return 'gap-3 py-2 pr-4 pl-16';
        if (props.depth === 1 || props.nested) return 'gap-3 py-2 pr-4 pl-11';
        if (props.density === 'flush') return 'gap-3 py-2';
        if (props.density === 'compact') return 'gap-2.5 rounded-control px-2.5 py-2';
        return 'gap-3 px-4 py-2';
    });
</script>

<template>
    <label
        :for="controlId"
        class="flex items-center text-compact text-text-heading"
        :class="[
            disabled ? 'cursor-default opacity-50' : 'cursor-pointer hover:bg-surface-hover',
            layoutClass,
        ]"
    >
        <Checkbox
            :id="controlId"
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
        <span class="min-w-0 flex-1 break-words">
            <span>{{ label }}</span>
            <span
                v-if="description"
                :id="descriptionId"
                class="ml-2 text-caption text-muted-foreground"
            >
                {{ description }}
            </span>
        </span>
        <span v-if="badge" class="shrink-0 text-2xs text-muted-foreground">
            {{ badge }}
        </span>
        <span
            v-if="trailing"
            class="shrink-0 text-caption whitespace-nowrap text-text-heading tabular-nums"
        >
            {{ trailing }}
        </span>
        <span
            v-if="reserveActionSpace"
            class="shrink-0"
            :class="actionSize === 'default' ? 'size-6' : 'size-3.5'"
            aria-hidden="true"
        />
    </label>
</template>
