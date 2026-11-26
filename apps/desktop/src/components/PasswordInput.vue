<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import type { AppIconName } from '@components/appIconMap';
    import { Button } from '@components/ui/button';
    import { Input } from '@components/ui/input';
    import { Tooltip } from '@components/ui/tooltip';
    import { computed, ref } from 'vue';

    import { t } from '@/i18n';

    interface Props {
        modelValue: string;
        placeholder?: string;
        disabled?: boolean;
        inputClass?: string;
        inputTestId?: string;
        variant?: 'default' | 'filled';
    }

    interface Emits {
        (e: 'update:modelValue', value: string): void;
        (e: 'input'): void;
    }

    withDefaults(defineProps<Props>(), {
        placeholder: '',
        disabled: false,
        inputClass: '',
        inputTestId: undefined,
        variant: 'default',
    });

    const emit = defineEmits<Emits>();

    const showPassword = ref(false);
    const visibilityIcon = computed<AppIconName>(() => (showPassword.value ? 'eye-off' : 'eye'));

    const togglePasswordVisibility = () => {
        showPassword.value = !showPassword.value;
    };

    const handleInput = (event: Event) => {
        const target = event.target as HTMLInputElement;
        emit('update:modelValue', target.value);
        emit('input');
    };
</script>

<template>
    <div class="relative mt-1.5">
        <Input
            :model-value="modelValue"
            :type="showPassword ? 'text' : 'password'"
            :placeholder="placeholder"
            :disabled="disabled"
            :data-testid="inputTestId"
            :variant="variant"
            :class="['h-auto py-2 pr-10 tracking-normal', inputClass]"
            @input="handleInput"
        />
        <Tooltip
            as-child
            :text="showPassword ? t('common.password.hide') : t('common.password.show')"
        >
            <Button
                type="button"
                variant="ghost"
                size="icon"
                :disabled="disabled"
                :aria-label="showPassword ? t('common.password.hide') : t('common.password.show')"
                :aria-pressed="showPassword"
                class="absolute top-1/2 right-2 h-7 w-7 -translate-y-1/2 rounded-md p-0 text-text-tertiary transition-colors hover:bg-surface-hover hover:text-text-secondary disabled:cursor-not-allowed disabled:opacity-50"
                @click="togglePasswordVisibility"
            >
                <AppIcon :name="visibilityIcon" class="h-5 w-5" />
            </Button>
        </Tooltip>
    </div>
</template>
