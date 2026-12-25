<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import type { AppIconName } from '@components/appIconMap';
    import { useId } from 'vue';

    import Checkbox from './Checkbox.vue';

    defineProps<{
        label: string;
        description?: string;
        trailing?: string;
        badge?: string;
        icon?: AppIconName;
        checked: boolean | 'indeterminate';
        disabled?: boolean;
        testId?: string;
        nested?: boolean;
        expanded?: boolean;
    }>();
    const emit = defineEmits<{
        'update:checked': [value: boolean | 'indeterminate'];
        navigate: [];
    }>();
    const descriptionId = useId();
    const controlId = useId();
</script>

<template>
    <div
        :data-testid="testId ? `${testId}-row` : undefined"
        class="flex items-start gap-3 py-2 text-compact text-text-heading"
        :class="[nested ? 'pr-4 pl-11' : 'px-4', disabled ? '' : 'hover:bg-surface-hover']"
    >
        <div class="flex h-6 shrink-0 items-center">
            <Checkbox
                :id="controlId"
                :model-value="checked"
                :aria-label="label"
                :aria-describedby="description ? descriptionId : undefined"
                :disabled="disabled"
                :data-testid="testId"
                @update:model-value="emit('update:checked', $event)"
            />
        </div>
        <div class="flex min-w-0 flex-1 items-start gap-1.5">
            <label :for="controlId" class="flex shrink-0 cursor-pointer items-center gap-3 py-0.5">
                <AppIcon
                    v-if="icon"
                    :name="icon"
                    class="size-4 shrink-0 text-text-secondary"
                    aria-hidden="true"
                />
                <span class="break-words">{{ label }}</span>
            </label>
            <button
                type="button"
                class="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-badge text-text-secondary hover:bg-surface-active focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-default disabled:opacity-50"
                :disabled="disabled"
                :aria-label="label"
                :aria-expanded="expanded ? 'true' : 'false'"
                :data-testid="testId ? `${testId}-expand` : undefined"
                @click="emit('navigate')"
            >
                <AppIcon
                    :name="expanded ? 'chevron-down' : 'chevron-right'"
                    class="size-3.5"
                    aria-hidden="true"
                />
            </button>
            <span
                v-if="description"
                :id="descriptionId"
                class="min-w-0 py-0.5 text-caption text-muted-foreground"
            >
                {{ description }}
            </span>
            <div v-if="$slots.controls" class="ml-auto shrink-0 py-0.5">
                <slot name="controls" />
            </div>
        </div>
        <span v-if="badge" class="shrink-0 py-0.5 text-2xs text-muted-foreground">
            {{ badge }}
        </span>
        <span
            v-if="trailing"
            class="w-16 shrink-0 py-0.5 text-right text-caption whitespace-nowrap tabular-nums"
        >
            {{ trailing }}
        </span>
    </div>
</template>
