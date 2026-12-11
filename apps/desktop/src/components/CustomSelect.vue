<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts" generic="T extends string | number">
    import EmptyState from '@components/EmptyState.vue';
    import {
        Select,
        SelectContent,
        SelectItem,
        SelectTrigger,
        SelectValue,
    } from '@components/ui/select';
    import { type AcceptableValue, Primitive, type SelectTriggerProps } from 'reka-ui';
    import { computed, ref, useAttrs } from 'vue';

    import { type MessageKey, t, tt } from '@/i18n';

    defineOptions({ inheritAttrs: false });

    interface Option {
        label: string;
        value: T;
        description?: string;
        iconSrc?: string;
        disabled?: boolean;
    }

    interface Props {
        modelValue: T | '';
        options: Option[];
        placeholder?: string;
        placeholderKey?: MessageKey;
        disabled?: boolean;
        protectOptionText?: boolean;
        open?: boolean;
        displayLabel?: string;
        triggerTestId?: string;
        contentTestId?: string;
        optionTestIdPrefix?: string;
        disablePortal?: boolean;
        triggerAs?: SelectTriggerProps['as'];
        triggerVariant?: 'default' | 'icon';
        size?: 'default' | 'sm';
    }

    interface Emits {
        (e: 'update:modelValue', value: T): void;
        (e: 'update:open', value: boolean): void;
        (e: 'focus', event: FocusEvent): void;
        (e: 'blur', event: FocusEvent): void;
    }

    const props = withDefaults(defineProps<Props>(), {
        placeholder: '',
        disabled: false,
        protectOptionText: false,
        open: undefined,
        displayLabel: '',
        triggerTestId: '',
        contentTestId: '',
        optionTestIdPrefix: '',
        disablePortal: false,
        triggerAs: 'button',
        triggerVariant: 'default',
        size: 'default',
    });

    const emit = defineEmits<Emits>();
    const slots = defineSlots<{
        trigger?(props: {
            option: Option | undefined;
            open: boolean;
            displayLabel: string;
        }): unknown;
        'option-actions'?(props: { option: Option }): unknown;
    }>();
    const attrs = useAttrs();

    const localOpen = ref(false);

    const isOpen = computed(() => props.open ?? localOpen.value);

    const selectedOption = computed(() => {
        return props.options.find((opt) => opt.value === props.modelValue);
    });

    const resolvedPlaceholder = computed(() => {
        if (props.placeholderKey) {
            return t(props.placeholderKey);
        }
        return props.placeholder ? tt(props.placeholder) : t('common.selectPlaceholder');
    });

    const selectOption = (value: T) => {
        if (props.options.find((option) => option.value === value)?.disabled) return;
        emit('update:modelValue', value);
    };

    const handleSelectValue = (value: AcceptableValue) => {
        if (typeof value === 'string' || typeof value === 'number') {
            selectOption(value as T);
        }
    };

    const updateOpen = (open: boolean) => {
        localOpen.value = open;
        emit('update:open', open);
    };

    function handleContentKeydown(event: KeyboardEvent): void {
        if (event.key !== 'Tab' || !slots['option-actions']) return;
        const content = event.currentTarget as HTMLElement;
        const targets = Array.from(
            content.querySelectorAll<HTMLElement>(
                ':is([role="option"]:not([data-disabled]), button:not(:disabled))'
            )
        );
        if (targets.length === 0) return;
        const currentIndex = Math.max(0, targets.indexOf(event.target as HTMLElement));
        const nextIndex =
            (currentIndex + (event.shiftKey ? -1 : 1) + targets.length) % targets.length;
        event.preventDefault();
        event.stopPropagation();
        targets[nextIndex]?.focus();
    }
</script>

<template>
    <Select
        :model-value="modelValue"
        :disabled="disabled"
        :open="isOpen"
        @update:model-value="handleSelectValue"
        @update:open="updateOpen"
    >
        <SelectTrigger
            v-bind="attrs"
            class="font-serif text-sm shadow-none inset-shadow-none transition-colors select-none"
            :class="{
                'w-full rounded-control border px-3 py-2 text-left':
                    triggerVariant === 'default' && size === 'default',
                'h-7 w-full rounded-control-sm border px-2 py-1 text-left text-dense leading-4':
                    triggerVariant === 'default' && size === 'sm',
                'size-11 shrink-0 justify-center rounded-full border-0 bg-surface-chip p-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus enabled:cursor-pointer':
                    triggerVariant === 'icon',
                'border-transparent text-text-heading hover:bg-surface-active':
                    !disabled && triggerVariant === 'icon',
                'border-transparent bg-surface-sunken text-text-heading hover:bg-surface-active':
                    !disabled && triggerVariant !== 'icon',
                'cursor-not-allowed border-transparent bg-surface-chip text-text-tertiary':
                    disabled && triggerVariant === 'icon',
                'cursor-not-allowed border-transparent bg-surface-sunken text-text-tertiary':
                    disabled && triggerVariant !== 'icon',
                'bg-surface-selected': isOpen && triggerVariant === 'default',
            }"
            :icon-class="triggerVariant === 'icon' ? 'hidden' : ''"
            :disabled="disabled"
            :as="triggerAs"
            :data-testid="triggerTestId || undefined"
            @focus="emit('focus', $event)"
            @blur="emit('blur', $event)"
        >
            <slot
                name="trigger"
                :option="selectedOption"
                :open="isOpen"
                :display-label="displayLabel"
            >
                <template v-if="displayLabel">
                    <span class="line-clamp-1">{{ displayLabel }}</span>
                </template>
                <template v-else-if="selectedOption">
                    <div class="flex min-w-0 items-center gap-2">
                        <img
                            v-if="selectedOption.iconSrc"
                            :src="selectedOption.iconSrc"
                            :alt="selectedOption.label"
                            class="h-4 w-4 shrink-0 rounded-xs object-contain"
                            :data-no-i18n="protectOptionText ? 'true' : undefined"
                            :translate="protectOptionText ? 'no' : undefined"
                        />
                        <span
                            class="line-clamp-1"
                            :data-no-i18n="protectOptionText ? 'true' : undefined"
                            :translate="protectOptionText ? 'no' : undefined"
                        >
                            {{ selectedOption.label }}
                        </span>
                    </div>
                </template>
                <SelectValue v-else :placeholder="resolvedPlaceholder" />
            </slot>
        </SelectTrigger>

        <SelectContent
            :data-testid="contentTestId || undefined"
            :disable-portal="disablePortal"
            :align="triggerVariant === 'icon' ? 'center' : 'start'"
            :class="
                triggerVariant === 'icon'
                    ? 'w-max max-w-[var(--reka-select-content-available-width)] min-w-36'
                    : 'w-[var(--reka-select-trigger-width)] min-w-[var(--reka-select-trigger-width)]'
            "
            @keydown.capture="handleContentKeydown"
        >
            <EmptyState
                v-if="options.length === 0"
                :title="t('common.emptyOptions')"
                size="compact"
            />
            <Primitive
                v-for="option in options"
                :key="option.value"
                :as-child="!$slots['option-actions']"
                :role="$slots['option-actions'] ? 'group' : undefined"
                :aria-label="$slots['option-actions'] ? option.label : undefined"
                :class="{
                    'flex items-center rounded-control pr-2': $slots['option-actions'],
                    'focus-within:bg-row-hover hover:bg-row-hover':
                        $slots['option-actions'] && option.value !== modelValue,
                    'bg-row-selected': $slots['option-actions'] && option.value === modelValue,
                }"
            >
                <SelectItem
                    :value="option.value"
                    :disabled="option.disabled"
                    :text-value="option.label"
                    :data-testid="
                        optionTestIdPrefix ? `${optionTestIdPrefix}${option.value}` : undefined
                    "
                    class="flex w-full text-left transition-colors"
                    :class="{
                        'px-2 py-1 text-compact leading-5': triggerVariant === 'icon',
                        'px-3 py-2 text-sm': triggerVariant === 'default',
                        'text-text-primary': option.value === modelValue,
                        'bg-row-selected data-[highlighted]:bg-row-selected':
                            !$slots['option-actions'] && option.value === modelValue,
                        'text-text-heading': option.value !== modelValue,
                        'min-w-0 flex-1 data-[highlighted]:bg-transparent':
                            $slots['option-actions'],
                    }"
                >
                    <div class="flex min-w-0 items-center gap-2">
                        <img
                            v-if="option.iconSrc"
                            :src="option.iconSrc"
                            :alt="option.label"
                            class="h-4 w-4 shrink-0 rounded-xs object-contain"
                            :data-no-i18n="protectOptionText ? 'true' : undefined"
                            :translate="protectOptionText ? 'no' : undefined"
                        />
                        <div class="min-w-0 flex-1">
                            <span
                                class="block truncate font-medium"
                                :data-no-i18n="protectOptionText ? 'true' : undefined"
                                :translate="protectOptionText ? 'no' : undefined"
                            >
                                {{ option.label }}
                            </span>
                            <span
                                v-if="option.description"
                                class="mt-0.5 line-clamp-3 text-xs text-text-tertiary"
                                :data-no-i18n="protectOptionText ? 'true' : undefined"
                                :translate="protectOptionText ? 'no' : undefined"
                            >
                                {{ option.description }}
                            </span>
                        </div>
                    </div>
                </SelectItem>
                <div
                    v-if="$slots['option-actions']"
                    class="flex shrink-0 items-center gap-1"
                    @keydown.enter.stop
                    @keydown.space.stop
                >
                    <slot name="option-actions" :option="option" />
                </div>
            </Primitive>
        </SelectContent>
    </Select>
</template>
