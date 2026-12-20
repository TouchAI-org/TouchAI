<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import type { AppIconName } from '@components/appIconMap';
    import { Button } from '@components/ui/button';
    import {
        DropdownMenu,
        DropdownMenuContent,
        DropdownMenuItem,
        DropdownMenuTrigger,
    } from '@components/ui/dropdown-menu';
    import { computed } from 'vue';

    import { TOOL_PERMISSION_MODES, type ToolPermissionMode } from '@/config/permissions';
    import { t } from '@/i18n';

    const props = defineProps<{
        id?: string;
        modelValue: ToolPermissionMode;
        disabled?: boolean;
        compact?: boolean;
        keyboardHighlightedValue?: ToolPermissionMode;
        boundary?: HTMLElement | null;
        align?: 'start' | 'center' | 'end';
    }>();
    const open = defineModel<boolean>('open', { default: false });
    const emit = defineEmits<{ 'update:modelValue': [value: ToolPermissionMode] }>();
    defineSlots<{
        trigger?(props: {
            disabled: boolean;
            id?: string;
            icon: AppIconName;
            label: string;
            mode: ToolPermissionMode;
        }): unknown;
    }>();

    const icons: Record<ToolPermissionMode, AppIconName> = {
        ask: 'shield-alert',
        'accept-edits': 'edit',
        auto: 'shield-check',
        'full-access': 'shield-off',
    };
    const options = computed(() =>
        TOOL_PERMISSION_MODES.map((value) => ({
            value,
            icon: icons[value],
            label: t(`settings.general.permissionMode.${value}.label`),
            description: t(`settings.general.permissionMode.${value}.description`),
        }))
    );
    const selected = computed(
        () => options.value.find((option) => option.value === props.modelValue) ?? options.value[0]!
    );

    function selectMode(value: ToolPermissionMode) {
        emit('update:modelValue', value);
    }

    function keepEditorFocus(event: Event) {
        if (props.compact) event.preventDefault();
    }
</script>

<template>
    <DropdownMenu v-model:open="open">
        <DropdownMenuTrigger as-child>
            <slot
                :id="id"
                name="trigger"
                :disabled="disabled ?? false"
                :icon="selected.icon"
                :label="selected.label"
                :mode="modelValue"
            >
                <Button
                    :id="id"
                    variant="outline"
                    class="w-full justify-between"
                    :disabled="disabled"
                >
                    <span class="flex min-w-0 items-center gap-2">
                        <AppIcon
                            :name="selected.icon"
                            class="size-4 shrink-0 text-text-secondary"
                        />
                        <span class="truncate">{{ selected.label }}</span>
                    </span>
                    <AppIcon name="chevron-down" class="size-4 shrink-0 text-text-tertiary" />
                </Button>
            </slot>
        </DropdownMenuTrigger>
        <DropdownMenuContent
            :align="align ?? 'start'"
            :disable-portal="Boolean(boundary)"
            :collision-boundary="boundary ?? []"
            :style="{ maxHeight: 'var(--reka-dropdown-menu-content-available-height)' }"
            :class="compact ? 'w-48 p-1.5' : 'w-72 p-1'"
            data-permission-mode-options
            @open-auto-focus="keepEditorFocus"
            @close-auto-focus="keepEditorFocus"
        >
            <DropdownMenuItem
                v-for="option in options"
                :key="option.value"
                role="menuitemradio"
                :aria-checked="modelValue === option.value"
                :aria-description="compact ? option.description : undefined"
                :data-permission-mode="option.value"
                :data-keyboard-highlighted="keyboardHighlightedValue === option.value || undefined"
                :class="
                    compact
                        ? 'h-8 rounded-control-sm px-2 py-1.5 text-compact data-[keyboard-highlighted=true]:bg-row-active'
                        : 'h-auto min-h-12 items-start gap-3 rounded-control px-3 py-2.5'
                "
                @select="selectMode(option.value)"
            >
                <AppIcon
                    :name="option.icon"
                    class="size-4 shrink-0 text-text-secondary"
                    :class="{ 'mt-0.5': !compact }"
                />
                <span class="min-w-0 flex-1">
                    <span class="block font-medium text-text-heading">
                        {{ option.label }}
                    </span>
                    <span v-if="!compact" class="mt-0.5 block text-xs leading-4 text-text-tertiary">
                        {{ option.description }}
                    </span>
                </span>
                <AppIcon
                    v-if="modelValue === option.value"
                    name="check"
                    class="size-4 shrink-0 text-text-secondary"
                    :class="{ 'mt-0.5': !compact }"
                />
            </DropdownMenuItem>
        </DropdownMenuContent>
    </DropdownMenu>
</template>
